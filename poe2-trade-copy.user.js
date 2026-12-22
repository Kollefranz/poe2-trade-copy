// ==UserScript==
// @name         PoE2 Trade - Copy Item
// @namespace    poe2-trade-copy
// @version      1.0.0
// @description  Adds a Copy button to PoE2 trade results that produces in-game style item text for Path of Building 2
// @match        https://www.pathofexile.com/trade2*
// @license      MIT
// @grant        GM_setClipboard
// @run-at       document-idle
// @noframes
// ==/UserScript==

(() => {
  'use strict';

  const SEPARATOR = '--------';
  const BUTTON_CLASS = 'poe2-copy-item';

  const ITEM_CLASSES = {
    'Amulet': 'Amulets', 'Belt': 'Belts', 'Body Armour': 'Body Armours', 'Boots': 'Boots', 'Bow': 'Bows',
    'Buckler': 'Bucklers', 'Charm': 'Charms', 'Claw': 'Claws', 'Crossbow': 'Crossbows', 'Dagger': 'Daggers',
    'Flail': 'Flails', 'Focus': 'Foci', 'Gloves': 'Gloves', 'Helmet': 'Helmets', 'Jewel': 'Jewels',
    'Life Flask': 'Life Flasks', 'Mana Flask': 'Mana Flasks',
    'One Hand Axe': 'One Hand Axes', 'One Hand Mace': 'One Hand Maces', 'One Hand Sword': 'One Hand Swords',
    'Quarterstaff': 'Quarterstaves', 'Quiver': 'Quivers', 'Ring': 'Rings', 'Sceptre': 'Sceptres',
    'Shield': 'Shields', 'Spear': 'Spears', 'Staff': 'Staves', 'Talisman': 'Talismans', 'Trap': 'Traps',
    'Two Hand Axe': 'Two Hand Axes', 'Two Hand Mace': 'Two Hand Maces', 'Two Hand Sword': 'Two Hand Swords',
    'Wand': 'Wands', 'Waystone': 'Waystones',
  };
  // Longest first, so "Two Hand Sword" and "Quarterstaff" win over shorter suffixes.
  const ITEM_CLASS_NAMES = Object.keys(ITEM_CLASSES).sort((a, b) => b.length - a.length);

  const VALUE_SUFFIXES = {
    '--colour-augmented': 'augmented',
    '--colour-unmet': 'unmet',
    '--colour-fire-damage': 'fire',
    '--colour-cold-damage': 'cold',
    '--colour-lightning-damage': 'lightning',
    '--colour-chaos-damage': 'chaos',
  };

  const IGNORED_MODS = ['pseudo', 'bonded', 'cosmetic', 'crucible', 'mercenary'];
  const FLAGS = ['Mirrored', 'Split', 'Unmodifiable', 'Sanctified', 'Twice Corrupted', 'Corrupted'];

  // The game's order within the prefix and suffix groups.
  const AFFIX_SOURCES = ['fractured', 'explicit', 'desecrated', 'crafted'];

  // Every Delirium mod shares one name and none has several stats, so these must never be grouped.
  const NEVER_HYBRID = ['Delirious', 'of Delirium'];

  // The site shows values with these bonuses included, while PoB adds them on top of rolls that have a range.
  const SCALES_MODS = /modifier magnitudes|effect of (?:prefix|suffix)es/i;

  class NotAdvanced extends Error {}

  // ---------------------------------------------------------------- reading

  function nodeText(node, withSuffixes = false) {
    if (node.nodeType === Node.TEXT_NODE) return node.data.replace(/\s+/g, ' ');
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    if (node.tagName === 'BR') return '\n';
    const text = [...node.childNodes].map((child) => nodeText(child, withSuffixes)).join('');
    const colour = withSuffixes && /var\((--[\w-]+)\)/.exec(node.getAttribute('style') ?? '')?.[1];
    return VALUE_SUFFIXES[colour] ? `${text} (${VALUE_SUFFIXES[colour]})` : text;
  }

  const cleanLines = (text) => text.split('\n').map((line) => line.trim()).filter(Boolean);

  const toLines = (node, withSuffixes) => cleanLines(nodeText(node, withSuffixes));

  function parseRanges(text) {
    return [...text.matchAll(/(-?\d+(?:\.\d+)?)(?:—(-?\d+(?:\.\d+)?))?/g)].map(([, a, b = a]) => ({
      min: Math.min(a, b),
      max: Math.max(a, b),
      decimals: Math.max(decimals(a), decimals(b)),
    }));
  }

  // "P1 [101—110] + P2 [33—38]" and "Impenetrable (≥75) + Shelled (≥60)" -> one entry per source mod
  function readSources(element) {
    const sources = [];
    for (const node of element.querySelector('.lc.l')?.childNodes ?? []) {
      if (node.nodeType === Node.TEXT_NODE) {
        const label = node.data.replace('+', '').trim();
        if (label || !sources.length || node.data.includes('+')) sources.push({ label, ranges: [] });
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        if (!sources.length) sources.push({ label: '', ranges: [] });
        sources.at(-1).ranges.push(...parseRanges(node.textContent));
      }
    }
    const names = element.querySelector('.lc.r')?.textContent.trim().split(' + ') ?? [];
    for (const [i, source] of sources.entries()) {
      const [, kind, tier] = /^([PS])(\d*)$/.exec(source.label) ?? [];
      source.kind = { P: 'Prefix', S: 'Suffix' }[kind];
      source.tier = tier;
      if (names.length === sources.length) {
        const [, name, level] = /^(.*?)\s*(?:\((?:≥(\d+))?[^()]*\))?$/.exec(names[i].trim());
        source.name = name;
        source.level = level;
      }
    }
    return sources;
  }

  function readMod(element) {
    const types = [...element.classList]
      .filter((name) => name.startsWith('item-mod--'))
      .map((name) => name.slice('item-mod--'.length));
    return {
      types,
      text: element.firstElementChild ? toLines(element.firstElementChild).join('\n') : '',
      sources: readSources(element),
    };
  }

  function readItem(row) {
    const popup = row.querySelector('.item-popup');
    const content = popup?.querySelector('.item-popup__content');
    const names = [...(popup?.querySelectorAll('.item-popup__header-line') ?? [])].map((e) => toLines(e).join(' '));
    if (!content || !names.length) throw new Error('No item found in this row');

    const frame = [...popup.classList]
      .map((name) => /^item-popup--(?:runic-)?(normal|magic|rare|unique|relic|supporter-foil|currency|gem)$/.exec(name)?.[1])
      .find(Boolean);
    const isFoil = frame === 'relic' || frame === 'supporter-foil';
    const rarity = isFoil ? 'Unique' : frame ? frame[0].toUpperCase() + frame.slice(1) : 'Normal';

    const properties = [];
    let itemClass, itemLevel, requirements;
    for (const element of content.querySelectorAll('.item-property')) {
      const lines = toLines(element, true);
      if (element.classList.contains('item-popup__property--requirements')) requirements = lines.join(' ');
      else if (element.querySelector('[data-field="ilvl"]')) itemLevel = lines[0];
      else if (!properties.length && !itemClass && lines.length === 1 && !/[:\d]/.test(lines[0])) itemClass = lines[0];
      else properties.push(...lines);
    }

    const mods = [...content.querySelectorAll('.item-mod')].map(readMod)
      .filter((mod) => !mod.types.some((type) => IGNORED_MODS.includes(type)));
    // Unrevealed desecrated mods are drawn as images, so only their affix kind can be read.
    const unrevealed = [...content.querySelectorAll('.item-mod--veiled .lc')]
      .map((e) => /\b(prefix|suffix)/.exec(e.className)?.[1])
      .filter(Boolean)
      .map((kind) => `Desecrated ${kind === 'prefix' ? 'Prefix' : 'Suffix'}`);

    const plainLines = [...content.children]
      .filter((e) => e.tagName === 'DIV' && !e.className)
      .flatMap((e) => toLines(e));

    return {
      names,
      rarity,
      isFoil,
      itemClass: findItemClass(itemClass, names.at(-1)),
      properties,
      requirements,
      itemLevel,
      sockets: [...row.querySelectorAll('.sockets .socket')].map((e) => (e.classList.contains('socket--jewel') ? 'J' : 'S')),
      skills: [...content.querySelectorAll('.item-popup__property--skill')]
        .map((e) => toLines(e).join(' ').replace(/^Grants Skill:?\s*/, 'Grants Skill: ')),
      mods: mods.filter((mod) => mod.text && !mod.types.includes('veiled')),
      unrevealed,
      unidentified: plainLines.some((line) => /^Unidentified\b/.test(line)),
      flags: FLAGS.filter((flag) => plainLines.includes(flag)),
    };
  }

  function findItemClass(shown, baseName) {
    const match = (text) => ITEM_CLASS_NAMES.find((name) => text === name || text.endsWith(` ${name}`));
    if (shown === 'Flask') return /Mana Flask/.test(baseName) ? 'Mana Flasks' : 'Life Flasks';
    if (shown) return ITEM_CLASSES[match(shown)] ?? shown;
    return ITEM_CLASSES[match(baseName)];
  }

  // ---------------------------------------------------------------- rolls

  const decimals = (number) => String(number).split('.')[1]?.length ?? 0;

  const sum = (numbers) => numbers.reduce((total, n) => total + n, 0);

  // Which numbers in the text are the rolled ones, given the total range of each roll.
  function matchRolls(numbers, totals, from = 0) {
    if (!totals.length) return [];
    for (let i = from; i <= numbers.length - totals.length; i++) {
      const value = Number(numbers[i].text);
      const [{ min, max }] = totals;
      if (value < min - 1e-6 || value > max + 1e-6) continue;
      const rest = matchRolls(numbers, totals.slice(1), i + 1);
      if (rest) return [i, ...rest];
    }
    return null;
  }

  // The site only shows the total, so spread it evenly within each mod's range. The sum always stays exact.
  function splitValue(value, ranges, places) {
    const scale = 10 ** places;
    const low = ranges.map((r) => Math.round(r.min * scale));
    const high = ranges.map((r) => Math.round(r.max * scale));
    const slack = sum(high) - sum(low);
    const target = Math.round(value * scale);
    const share = slack ? (target - sum(low)) / slack : 0;
    const parts = low.map((min, i) => Math.floor(min + (high[i] - min) * share));
    let missing = target - sum(parts);
    for (let i = 0; missing > 0 && i < parts.length; i++) {
      const extra = Math.min(missing, high[i] - parts[i]);
      parts[i] += extra;
      missing -= extra;
    }
    return parts.map((part) => (part / scale).toFixed(places));
  }

  const negate = (range) => ({ ...range, min: -range.max || 0, max: -range.min || 0 });

  const OPPOSITES = { increased: 'reduced', reduced: 'increased', more: 'less', less: 'more' };

  const formatRoll = (value, min, max) => (min === max ? `${value}` : `${value}(${min}-${max})`);

  // Returns the mod text once per source, with rolls written as value(min-max).
  function annotate(mod) {
    if (!mod.sources.length) return [mod.text];
    const numbers = [...mod.text.matchAll(/(?<![\w.])-?\d+(?:\.\d+)?/g)].map((m) => ({ text: m[0], index: m.index }));
    let rolls = mod.sources.map((source) => source.ranges);
    const count = rolls[0].length;
    if (rolls.some((ranges) => ranges.length !== count)) throw new NotAdvanced('sources have different roll counts');
    if (!count) {
      if (rolls.length > 1) throw new NotAdvanced('combined stat without ranges');
      return [mod.text];
    }

    const totalsOf = (list) => list[0].map((_, i) => ({
      min: sum(list.map((ranges) => ranges[i].min)),
      max: sum(list.map((ranges) => ranges[i].max)),
    }));
    let picked = matchRolls(numbers, totalsOf(rolls));
    if (!picked) {
      // "25% reduced" is listed as [-25]
      const negated = rolls.map((ranges) => ranges.map(negate));
      picked = matchRolls(numbers, totalsOf(negated));
      if (picked) rolls = negated;
    }
    if (!picked && rolls.length === 1) {
      // Fixed values are sometimes left out of the text
      const rolling = [rolls[0].filter((r) => r.min !== r.max).map((r) => (r.max < 0 ? negate(r) : r))];
      picked = matchRolls(numbers, totalsOf(rolling));
      if (picked) rolls = rolling;
    }
    if (!picked) throw new NotAdvanced(`value outside its listed range: ${mod.text}`);

    const values = picked.map((n, i) => {
      const places = Math.max(decimals(numbers[n].text), ...rolls.map((ranges) => ranges[i].decimals));
      return rolls.length === 1
        ? [numbers[n].text]
        : splitValue(Number(numbers[n].text), rolls.map((ranges) => ranges[i]), places).map((v) => String(Number(v)));
    });
    return rolls.map((ranges, s) => {
      let text = mod.text;
      for (let i = picked.length - 1; i >= 0; i--) {
        const { index, text: original } = numbers[picked[i]];
        const { min, max } = ranges[i];
        const value = values[i][s];
        const before = text.slice(0, index);
        const after = text.slice(index + original.length);
        const [, word] = /^% (increased|reduced|more|less)\b/.exec(after) ?? [];
        // A source that works against the shown total, e.g. 50% reduced within "20% increased"
        if (value < 0 && word) text = `${before}${formatRoll(-value, -max, -min)}% ${OPPOSITES[word]}${after.slice(2 + word.length)}`;
        else text = (value < 0 ? before.replace(/\+$/, '') : before) + formatRoll(value, min, max) + after;
      }
      return text;
    });
  }

  // ---------------------------------------------------------------- writing

  const capitalise = (word) => word[0].toUpperCase() + word.slice(1);

  const affixSource = (mod) => AFFIX_SOURCES.find((source) => mod.types.includes(source)) ?? 'explicit';

  const tagged = (mod, tag) => mod.text.split('\n').map((line) => `${line} (${tag})`);

  // Rolls on implicits, enchants and uniques are informational, so an odd one is just left bare.
  function annotateFixedMod(mod) {
    const sources = mod.sources.length < 2 ? mod.sources : [{
      ranges: mod.sources[0].ranges.map((r, i) => ({
        min: sum(mod.sources.map((s) => s.ranges[i]?.min ?? NaN)),
        max: sum(mod.sources.map((s) => s.ranges[i]?.max ?? NaN)),
        decimals: r.decimals,
      })),
    }];
    try {
      return annotate({ ...mod, sources })[0].split('\n');
    } catch (error) {
      if (error instanceof NotAdvanced) return mod.text.split('\n');
      throw error;
    }
  }

  function uniqueModLines(mods) {
    return mods.flatMap((mod) => {
      const source = affixSource(mod);
      const kind = mod.types.includes('mutated') ? 'Vaal Unique' : source === 'explicit' ? 'Unique' : `${capitalise(source)} Unique`;
      return [`{ ${kind} Modifier }`, ...annotateFixedMod(mod)];
    });
  }

  function affixModLines(mods) {
    const affixes = new Map();
    for (const mod of mods) {
      if (!mod.sources.length) throw new NotAdvanced(`no affix details: ${mod.text}`);
      const texts = annotate(mod);
      for (const [i, { kind, tier, name, level }] of mod.sources.entries()) {
        if (!kind || !name) throw new NotAdvanced(`unknown affix: ${mod.text}`);
        const source = affixSource(mod);
        const separate = NEVER_HYBRID.includes(name) ? mod.text : '';
        const key = [source, kind, tier, name, level, separate].join('|');
        if (!affixes.has(key)) affixes.set(key, { source, kind, tier, name, lines: [] });
        affixes.get(key).lines.push(...texts[i].split('\n'));
      }
    }
    const rank = ({ kind, source }) => (kind === 'Prefix' ? 0 : AFFIX_SOURCES.length) + AFFIX_SOURCES.indexOf(source);
    return [...affixes.values()].sort((a, b) => rank(a) - rank(b)).flatMap(({ source, kind, tier, name, lines }) => {
      const prefix = source === 'explicit' ? '' : `${capitalise(source)} `;
      return [`{ ${prefix}${kind} Modifier "${name}"${tier ? ` (Tier: ${tier})` : ''} }`, ...lines];
    });
  }

  function plainModLines(mods) {
    return mods.flatMap((mod) => {
      const tag = mod.types.includes('mutated') ? 'mutated' : affixSource(mod);
      return tag === 'explicit' ? mod.text.split('\n') : tagged(mod, tag);
    });
  }

  function modSections(item) {
    const ofType = (type) => item.mods.filter((mod) => mod.types.includes(type));
    const enchants = ofType('enchant');
    const implicits = ofType('implicit');
    // The game's own text leaves out Bonded lines, and PoB rebuilds them from the runes.
    const runes = ofType('rune').filter((mod) => !mod.text.startsWith('Bonded:'));
    const explicits = item.mods.filter((mod) =>
      !['enchant', 'implicit', 'rune', 'utility'].some((type) => mod.types.includes(type)));

    const common = [runes.flatMap((mod) => tagged(mod, 'rune')), item.skills];
    try {
      if (item.mods.some((mod) => SCALES_MODS.test(mod.text))) throw new NotAdvanced('item scales its own mods');
      if (item.properties.some((line) => /^Quality \(/.test(line))) throw new NotAdvanced('item has catalyst quality');
      if (item.flags.includes('Sanctified')) throw new NotAdvanced('sanctified rolls are already scaled');
      return [
        enchants.flatMap((mod) => annotateFixedMod(mod).map((line) => `${line} (enchant)`)),
        ...common,
        implicits.flatMap((mod) => ['{ Implicit Modifier }', ...annotateFixedMod(mod)]),
        item.rarity === 'Unique' ? uniqueModLines(explicits) : affixModLines(explicits),
      ];
    } catch (error) {
      if (!(error instanceof NotAdvanced)) throw error;
      console.info(`[PoE2 Copy Item] Using the simple format: ${error.message}`);
      return [
        enchants.flatMap((mod) => tagged(mod, 'enchant')),
        ...common,
        implicits.flatMap((mod) => tagged(mod, 'implicit')),
        plainModLines(explicits),
      ];
    }
  }

  function formatItem(item) {
    const utility = item.mods.filter((mod) => mod.types.includes('utility')).flatMap((mod) => mod.text.split('\n'));
    const sections = [
      [item.itemClass && `Item Class: ${item.itemClass}`, `Rarity: ${item.rarity}`, ...item.names],
      [...item.properties, ...utility],
      [item.requirements],
      [item.sockets.length ? `Sockets: ${item.sockets.map((s) => `${s} `).join('')}` : ''],
      [item.itemLevel],
      ...modSections(item),
      item.unrevealed,
      [item.unidentified && 'Unidentified'],
      [item.mods.some((mod) => mod.types.includes('fractured')) && 'Fractured Item'],
      ...item.flags.map((flag) => [flag]),
      [item.isFoil && 'Foil Unique'],
    ];
    return sections
      .map((lines) => lines.filter(Boolean).join('\n'))
      .filter(Boolean)
      .join(`\n${SEPARATOR}\n`);
  }

  // ---------------------------------------------------------------- button

  async function writeClipboard(text) {
    if (typeof GM_setClipboard === 'function') GM_setClipboard(text, 'text/plain');
    else await navigator.clipboard.writeText(text);
  }

  async function onCopy(event) {
    event.preventDefault();
    event.stopPropagation();
    const button = event.currentTarget;
    try {
      await writeClipboard(formatItem(readItem(button.closest('.row'))));
      button.textContent = 'Copied';
    } catch (error) {
      console.error('[PoE2 Copy Item]', error);
      button.textContent = 'Failed';
    }
    clearTimeout(button.resetTimer);
    button.resetTimer = setTimeout(() => { button.textContent = 'Copy'; }, 1200);
  }

  function addButtons() {
    for (const popup of document.querySelectorAll('.row[data-id] .middle .item-popup')) {
      const left = popup.closest('.row').querySelector('.left');
      if (!left || left.querySelector(`.${BUTTON_CLASS}`)) continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `${BUTTON_CLASS} btn btn-default btn-xs`;
      button.textContent = 'Copy';
      button.title = 'Copy item text for Path of Building';
      button.style.cssText = 'position:absolute;top:8px;left:46px;z-index:2;min-width:52px';
      button.addEventListener('click', onCopy);
      left.append(button);
    }
  }

  new MutationObserver(addButtons).observe(document.body, { childList: true, subtree: true });
  addButtons();
})();
