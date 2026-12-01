// sc4sap:program-to-spec — Screen mockup renderer (SVG → PNG)
//
// PURPOSE
//   Produce PNG images of Selection Screen and ALV layout for the
//   "Inputs & Screens" sheet of a generated spec xlsx. Replaces the older
//   cell-border wireframe approach (v5..v7) with embedded images.
//
// PUBLIC API
//   renderSelectionScreenSVG({ toolbar?, blocks | fields… })  → svg string
//   renderAlvLayoutSVG({ columns, sampleRows, maxRows=3 })   → svg string
//   rasterizeSvgToPng(svg, { width, height })                → Promise<Buffer|null>
//   renderScreenImages(spec)                                 → Promise<{selection,alv}|null>
//
// TOKEN ECONOMY (MANDATORY — propagated from SKILL.md)
//   · ALV sample rows capped at 3 (configurable up to 5).
//   · Minimal SVG: no gradients, no shadows, no emoji glyph payloads.
//   · Drop SVG/PNG temp files after rasterization (tmp folder auto-cleaned).
//
// FALLBACK POLICY
//   rasterizeSvgToPng returns null when no headless browser is available
//   (Edge/Chrome/Chromium not on PATH, or spawn error). Callers must
//   degrade to the legacy cell-border wireframe helpers in
//   rich-xlsx-template.mjs (screenFrameRow/screenSubtitleRow/screenMerge)
//   so spec generation never crashes on CI without Chrome.

import { spawn, spawnSync } from 'node:child_process';
import { writeFileSync, readFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir, platform } from 'node:os';
import { join } from 'node:path';
import { inflateSync, deflateSync } from 'node:zlib';
import { drawFreeFlow, measureFlowNode, isFreeGraph } from './flow-draw.mjs';

// ──────────────────────────────────────────────────────────────
// SVG templates — minimal, no gradients
// ──────────────────────────────────────────────────────────────

function xml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// Callout anchors (program-to-manual). A screen element is wrapped in
// <g data-anchor="prefix:id"> so a manual can find it and draw a numbered
// callout on it; the wrapper draws nothing, so images are unchanged.
//   tb:<code|label>   selection-screen toolbar button
//   block:<label>     selection-screen block frame title
//   frame:<label>     block nested inside a block (selection item type 'frame')
//   sel:<name|group>  selection-screen row (radio option: sel:<option name>)
//   col:<name>        ALV column header
//   pai:<code> / alv:<code>   GUI status / ALV toolbar button
//   fld:<name|code|label>     dynpro element above the grid
//   title / pane:<title>      screen title bar / multi-pane title
//   gridtitle                 ALV grid title bar (alv.gridTitle)
const anchorKey = (prefix, id) => (id == null || id === '' ? '' : `${prefix}:${id}`);
const anchored = (key, inner) => (key && inner ? `<g data-anchor="${xml(key)}">${inner}</g>` : inner);
const selAnchor = (it) => anchorKey('sel', it?.name || it?.group || it?.label || it?.text);

function wrapTextSvg(text, charsPerLine = 60) {
  const words = text.split(' ');
  const lines = [];
  let current = '';
  for (const w of words) {
    if (current.length + w.length + 1 > charsPerLine && current) {
      lines.push(current);
      current = w;
    } else {
      current = current ? current + ' ' + w : w;
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : [''];
}

// ──────────────────────────────────────────────────────────────
// Localized legend strings (auto-derived per spec).
// Extended by adding a new `lang` key; missing keys fall back to 'ko'.
// ──────────────────────────────────────────────────────────────
const LEGEND = {
  ko: {
    required:       '필수 입력',
    dropdown:       '▼ 복수 선택',
    range:          '~ 범위(LOW~HIGH)',
    status_done:    '완료',
    status_partial: '부분입고',
    status_open:    '미입고',
    hotspot_text:   '밑줄 파랑',
    hotspot_label:  'Hotspot (더블클릭 이동)',
    editable_cell:  '노랑 셀',
    editable_cell_white: '흰 셀',
    editable_label: '편집 가능',
    block_label:    '조회 조건',
    option_label:   '옵션',
    flow_heading:   '처리 흐름도',
    pane_caption:   '트리 노드 클릭 시 우측 갱신',
    fc_terminal:    '시작 · 종료',
    fc_process:     '처리',
    fc_decision:    '분기 (조건)',
    fc_message:     '메시지 · 예외',
    fc_yes:         '예',
    fc_no:          '아니오',
  },
  en: {
    required:       'Required',
    dropdown:       '▼ Multi-select',
    range:          '~ Range (LOW~HIGH)',
    status_done:    'Done',
    status_partial: 'Partial',
    status_open:    'Open',
    hotspot_text:   'Blue underline',
    hotspot_label:  '= Hotspot (click to navigate)',
    editable_cell:  'Yellow cell',
    editable_cell_white: 'White cell',
    editable_label: '= Editable',
    block_label:    'Selection Criteria',
    option_label:   'Options',
    flow_heading:   'Process Flow',
    pane_caption:   'Click a tree node to refresh the right pane',
    fc_terminal:    'Start · End',
    fc_process:     'Process',
    fc_decision:    'Decision',
    fc_message:     'Message · Exception',
    fc_yes:         'Yes',
    fc_no:          'No',
  },
  ja: {
    required:       '必須入力',
    dropdown:       '▼ 複数選択',
    range:          '~ 範囲(LOW~HIGH)',
    status_done:    '完了',
    status_partial: '一部入荷',
    status_open:    '未入荷',
    hotspot_text:   '青下線',
    hotspot_label:  '= Hotspot (ダブルクリックで遷移)',
    editable_cell:  '黄色セル',
    editable_cell_white: '白セル',
    editable_label: '= 編集可能',
    block_label:    '照会条件',
    option_label:   'オプション',
    flow_heading:   '処理フロー',
    pane_caption:   'ツリーノードをクリックすると右側を更新',
    fc_terminal:    '開始 · 終了',
    fc_process:     '処理',
    fc_decision:    '分岐 (条件)',
    fc_message:     'メッセージ · 例外',
    fc_yes:         'はい',
    fc_no:          'いいえ',
  },
};
function legendFor(lang) { return LEGEND[lang] || LEGEND.ko; }

// Output scale factor — applied to the outer SVG width/height (and to the
// metrics helpers so the headless browser viewport matches). The viewBox
// stays at the original coordinate space so all internal positions/fonts are
// unchanged; the browser simply renders the same SVG content at 15% larger.
// Raise to make mockup PNGs bigger/crisper; lower if embedded images become
// too wide for the Inputs & Screens sheet.
const RENDER_SCALE = 1.15;

// Approximate pixel width of a text string at 12 px font.
// Conservative estimate: ASCII ≈ 7 px, CJK/full-width ≈ 13 px.
// Used to lay out the selection-screen label column dynamically so that
// long English labels (e.g. "Distribution Channel (S_VTWEG)") don't run
// underneath the input boxes — the previous fixed inputX=200 truncated
// anything wider than 162 px.
export function approxTextWidthPx(s) {
  let w = 0;
  for (const ch of String(s ?? '')) {
    w += (ch.charCodeAt(0) > 0x7F ? 13 : 7);
  }
  return w;
}

// Shared image-mockup polish (v13): soft drop-shadow + rounded-top header path,
// so Selection/ALV mockups match the v12 flowchart + v13 process/sequence look.
const IMG_SHADOW = '<filter id="imgsh" x="-8%" y="-20%" width="116%" height="142%"><feDropShadow dx="0" dy="1.4" stdDeviation="1.6" flood-color="#8C9BAA" flood-opacity="0.4"/></filter>';
// ──────────────────────────────────────────────────────────────
// Screen themes — the look of SAP screens in the mockups
// ──────────────────────────────────────────────────────────────
// 'signature' (default) draws screens as SAP GUI's Signature theme with its
// default blue-grey colour scheme: title area, flat application toolbar,
// group boxes with a header strip, square ALV grid with a grey header.
// 'signature-pink' is the same theme with the pink system colour scheme; its
// values were sampled from real SAP GUI screenshots, and the default scheme
// is those values with the hue moved to Signature blue (lightness and
// saturation kept). 'modern' is the earlier sc4sap look, unchanged.
// A theme may also be an object: { base: 'signature', page: '#…', … }.
const SIGNATURE = {
  flat: true,
  page: '#DEE8F4', titleTop: '#BCCDE0', titleBot: '#ADC2DB', titleInk: '#1B2A3A',
  toolbar: '#CEDAE8', toolbarLine: '#B3C4D8', frameHead: '#C4D7EC', frameLine: '#92AFD0',
  ink: '#000000', muted: '#4A5664', inputFill: '#FFFFFF', inputLine: '#8E9BA8', dropFill: '#E7EEF5',
  gridHeadTop: '#D8DDE2', gridHeadBot: '#D0D6DC', gridLine: '#9FAAB7', cellLine: '#C3CEDA',
  cell: '#DFE9F5', keyCell: '#BFCAD6', editFill: '#FFFFFF', editLine: '#7F8C99',
  pushTop: '#FBFCFD', pushBot: '#E3E9EF', pushLine: '#8C9AAA', link: '#1A4FA0',
};
export const SCREEN_THEMES = {
  signature: SIGNATURE,
  'signature-pink': {
    ...SIGNATURE,
    page: '#F4DEE2', titleTop: '#E0BCC4', titleBot: '#DBADB5', titleInk: '#2A1A1E',
    toolbar: '#E8CED4', toolbarLine: '#D6B0B8', frameHead: '#ECC4CC', frameLine: '#D0929D',
    dropFill: '#F4E6E9', gridHeadTop: '#E2D8D9', gridHeadBot: '#DCD0D1', gridLine: '#B79FA2',
    cellLine: '#DCC3C8', cell: '#F5DFE4', keyCell: '#D5BFC2', pushBot: '#EFE2E5', pushLine: '#A88E94',
  },
  // SAP GUI's Quartz Light and Belize themes: upright titles, white or light
  // surfaces, the theme's blue on buttons and links. Colours approximate SAP's
  // published theme colours (not sampled from screenshots).
  quartz: {
    ...SIGNATURE, upright: true,
    page: '#F7F7F7', titleTop: '#FFFFFF', titleBot: '#FFFFFF', titleInk: '#32363A',
    toolbar: '#FFFFFF', toolbarLine: '#D9D9D9', frameHead: '#EDEFF0', frameLine: '#D9D9D9',
    ink: '#32363A', muted: '#6A6D70', inputLine: '#89919A', dropFill: '#F2F2F2',
    gridHeadTop: '#F2F2F2', gridHeadBot: '#F2F2F2', gridLine: '#C9CCCF', cellLine: '#E4E4E4',
    cell: '#FFFFFF', keyCell: '#EDF0F3', editLine: '#89919A',
    pushTop: '#FFFFFF', pushBot: '#FFFFFF', pushLine: '#0A6ED1', link: '#0A6ED1',
  },
  belize: {
    ...SIGNATURE, upright: true,
    page: '#EFF4F9', titleTop: '#DCE8F2', titleBot: '#DCE8F2', titleInk: '#1D3649',
    toolbar: '#F7F9FB', toolbarLine: '#C9D8E6', frameHead: '#E3EDF6', frameLine: '#BFD0E0',
    ink: '#333333', muted: '#666666', inputLine: '#BFBFBF', dropFill: '#F2F2F2',
    gridHeadTop: '#F2F2F2', gridHeadBot: '#F2F2F2', gridLine: '#BFBFBF', cellLine: '#E5E5E5',
    cell: '#FFFFFF', keyCell: '#E3EDF6', editLine: '#999999',
    pushTop: '#F7F7F7', pushBot: '#F7F7F7', pushLine: '#346187', link: '#346187',
  },
  modern: { flat: false },
};
/** Theme name or { base, …overrides } → palette. Unknown names fall back to 'signature'. */
export function resolveScreenTheme(theme) {
  if (theme && typeof theme === 'object') {
    return { ...(SCREEN_THEMES[theme.base] || SIGNATURE), ...theme };
  }
  return SCREEN_THEMES[String(theme || '').toLowerCase()] || SIGNATURE;
}
// The palette of the render in progress. Public renderers set it with
// useTheme() and restore it when they return; a nested render that is not
// given a theme keeps its caller's, so a whole screen draws in one theme.
let TH = null;
function useTheme(theme) {
  const prev = TH;
  TH = theme != null ? resolveScreenTheme(theme) : (TH || SIGNATURE);
  return () => { TH = prev; };
}
const flat = () => (TH || SIGNATURE).flat;
/** Title area of the flat themes: two-stop gradient, bold title (italic in Signature). */
function sigTitleBar(id, x, y, w, h, title) {
  const t = TH || SIGNATURE;
  return `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${t.titleTop}"/><stop offset="1" stop-color="${t.titleBot}"/></linearGradient></defs>`
    + `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${id})"/>`
    + `<text x="${x + 12}" y="${y + h / 2 + 5}" font-size="14" font-weight="700"${t.upright ? '' : ' font-style="italic"'} fill="${t.titleInk}">${xml(title)}</text>`;
}
// Gradient ids come from the palette, not a counter: the same input renders
// byte-identical SVG, and screens inlined into one HTML page that share an id
// also share the identical gradient it names.
const gradId = (p) => {
  const t = TH || SIGNATURE;
  return `${p}-${[t.page, t.titleTop, t.titleBot, t.gridHeadTop, t.gridHeadBot, t.pushTop, t.pushBot].join('').replace(/[^0-9A-Za-z]/g, '')}`;
};

function roundedTopRectPath(x, y, w, h, r) {
  return `M${x},${y + h} V${y + r} a${r},${r} 0 0 1 ${r},-${r} H${x + w - r} a${r},${r} 0 0 1 ${r},${r} V${y + h} Z`;
}

/**
 * Selection-screen mockup (v14 — block / control model).
 *
 * Preferred input — one block per SELECTION-SCREEN BEGIN OF BLOCK:
 *   { toolbar?: [label | { label }],          // SSCRFIELDS-FUNCTXT_01..05 buttons
 *     blocks:   [{ label, items: [item, ...] }] }
 *
 * item.type (omitted → 'param', or 'range' when the legacy `range: true` is set):
 *   'param'       { name, label, required?, default?, note? }          PARAMETERS
 *   'range'       { name, label, required?, default?, defaultHigh?,    SELECT-OPTIONS
 *                   noIntervals?, noExtension?, note? }
 *   'checkbox'    { name, label, checked?, labelLeft?, note? }         PARAMETERS … AS CHECKBOX
 *                                                                       (labelLeft = COMMENT before it on one line)
 *   'radioGroup'  { group, label?, layout?: 'vertical'|'horizontal',   PARAMETERS … RADIOBUTTON GROUP
 *                   options: [{ name, label, selected? }], note? }     (horizontal = BEGIN OF LINE;
 *                                                                       label = leading COMMENT on that line)
 *   'checkboxGroup' { label?, layout?, options: [{ name, label,        several AS CHECKBOX on one line
 *                   checked? }], note? }
 *   'pushbutton'  { label, name?, note? }                              SELECTION-SCREEN PUSHBUTTON
 *   'comment'     { text }                                             SELECTION-SCREEN COMMENT
 *
 * Legacy input `{ blockLabel, fields, optionBlockLabel, optionFields }` is
 * converted to two blocks (optionFields → checkboxes) so older image-spec
 * files keep rendering.
 *
 * `default` / `defaultHigh` are drawn in grey inside the input box so the
 * mockup matches the real screen. The older `defaultLow` key stays
 * documentation-only (ignored here).
 *
 * `lang` controls the default block labels + bottom legend ('ko' | 'en' | 'ja').
 */
const SEL = {
  rowH: 24, LABEL_X: 38, LABEL_GAP: 16, BOX_W: 150, SEP_GAP: 8,
  BLOCK_PAD_TOP: 20, BLOCK_PAD_BOTTOM: 16, BLOCK_GAP: 26,
  BTN_ROW_H: 30, RADIO_GAP: 36, TOOLBAR_H: 30, MAX_W: 1400, TITLE_H: 30,
  FRAME_X: 22, FRAME_PAD_TOP: 18, FRAME_PAD_BOTTOM: 8, FRAME_GAP: 6,
};

const isChoiceGroup = (t) => t === 'radioGroup' || t === 'checkboxGroup';

function selItemType(it) {
  return it?.type || (it?.range ? 'range' : 'param');
}

// Coerce malformed JSON (null / object / string where an array belongs) and drop null entries.
const selArr = (x) => (Array.isArray(x) ? x.filter(v => v != null) : []);

// A 'frame' item is a BEGIN OF BLOCK nested inside another block: its own
// border and title, with its items laid out in the parent's columns.
const normSelItem = (it) => (isChoiceGroup(it.type) ? { ...it, options: selArr(it.options) }
  : it.type === 'frame' ? { ...it, items: selArr(it.items).map(normSelItem) } : it);
/** Every control of a block, with nested frames opened up. */
const leafItems = (items) => items.flatMap(it => (it.type === 'frame' ? leafItems(it.items) : [it]));

function normalizeSelection(sel, L) {
  const { blockLabel, optionBlockLabel } = sel || {};
  const toolbar = selArr(sel?.toolbar), blocks = selArr(sel?.blocks);
  const fields = selArr(sel?.fields), optionFields = selArr(sel?.optionFields);
  if (blocks.length) {
    return {
      toolbar,
      blocks: blocks.map(b => ({
        label: b.label || '',
        items: selArr(b.items).map(normSelItem),
      })),
    };
  }
  const out = [];
  if (fields.length || !optionFields.length) out.push({ label: blockLabel || L.block_label, items: fields });
  if (optionFields.length) {
    out.push({ label: optionBlockLabel || L.option_label, items: optionFields.map(f => ({ ...f, type: f.type || 'checkbox' })) });
  }
  return { toolbar, blocks: out };
}

const selLabelText = (it) => (it?.name ? `${it.label ?? ''} (${it.name})` : String(it?.label ?? ''));
const toolbarText = (t) => String(typeof t === 'string' ? t : t?.label ?? '');

// Single source of truth for geometry — used by both the SVG renderer and
// selectionScreenMetrics() so the headless viewport never drifts from the SVG.
function layoutSelectionScreen(selection, lang) {
  const L = legendFor(lang);
  const { toolbar, blocks } = normalizeSelection(selection, L);
  const S = SEL;

  // Label column is sized only from controls that actually sit in it.
  const colLabels = [];
  for (const b of blocks) for (const it of leafItems(b.items)) {
    const t = selItemType(it);
    if (t === 'param' || t === 'range' || (t === 'checkbox' && it.labelLeft)) colLabels.push(selLabelText(it));
  }
  const maxLabelPx = colLabels.length ? Math.max(...colLabels.map(approxTextWidthPx)) : 150;
  const inputX = Math.max(200, S.LABEL_X + maxLabelPx + S.LABEL_GAP);
  const sepX = inputX + S.BOX_W + S.SEP_GAP;
  const highX = sepX + 10;
  const rangeDropX = highX + S.BOX_W + 2;
  const rangeNoteX = rangeDropX + 28;

  // A labelled choice group (leading COMMENT on a BEGIN OF LINE) starts its options right after
  // the widest group label — like SAP's short COMMENT column — aligned across all labelled groups.
  const groupLabels = [];
  for (const b of blocks) for (const it of leafItems(b.items)) {
    if (isChoiceGroup(selItemType(it)) && it.label) groupLabels.push(approxTextWidthPx(it.label));
  }
  const groupOptX = S.LABEL_X + (groupLabels.length ? Math.max(...groupLabels) : 0) + 40;
  const groupX = (it) => (it.label ? groupOptX : S.LABEL_X);
  // Width: base grid + note reserve, widened for toolbar / horizontal choice groups, capped.
  const radioW = (o) => 20 + approxTextWidthPx(selLabelText(o));
  let need = rangeNoteX + 200;
  if (toolbar.length) need = Math.max(need, 20 + toolbar.reduce((s, t) => s + approxTextWidthPx(toolbarText(t)) + 34, 0));
  for (const b of blocks) for (const it of leafItems(b.items)) {
    const t = selItemType(it);
    const noteW = it.note ? approxTextWidthPx(it.note) + 20 : 0;
    if (isChoiceGroup(t)) {
      const opts = it.options || [];
      const optsW = it.layout === 'horizontal'
        ? opts.reduce((s, o) => s + radioW(o) + S.RADIO_GAP, 0)
        : Math.max(0, ...opts.map(radioW)) + S.RADIO_GAP;
      need = Math.max(need, groupX(it) + optsW + noteW);
    } else if (noteW) {
      // Mirror the note x-positions used by the renderer so long notes are never clipped.
      const noteX = t === 'range' ? (it.noIntervals ? inputX + S.BOX_W + 30 : rangeNoteX)
        : t === 'param' ? inputX + S.BOX_W + 14
        : t === 'checkbox' ? (it.labelLeft ? inputX + 30 : S.LABEL_X + 40 + approxTextWidthPx(selLabelText(it)))
        : t === 'pushbutton' ? S.LABEL_X + Math.max(120, approxTextWidthPx(it.label) + 40) + 14
        : 0;
      need = Math.max(need, noteX + noteW);
    }
  }
  const w = Math.min(S.MAX_W, Math.max(900, need));

  // Optional title area (the program title SAP shows above the selection screen).
  const titleH = selection?.title ? S.TITLE_H : 0;
  let y = titleH + (toolbar.length ? S.TOOLBAR_H + 12 : 0);
  const placed = [];
  for (const b of blocks) {
    const top = y + 20;
    let cy = top + S.BLOCK_PAD_TOP;
    const rows = [];
    const place = (items) => { for (const it of items) {
      const t = selItemType(it);
      if (t === 'frame') {
        // The frame row comes first so its border is drawn under its items.
        const frame = { it, t, y: cy, h: 0 };
        rows.push(frame);
        cy += S.FRAME_PAD_TOP;
        place(it.items || []);
        cy += S.FRAME_PAD_BOTTOM;
        frame.h = cy - frame.y;
        cy += S.FRAME_GAP;
      } else if (isChoiceGroup(t)) {
        const opts = it.options || [];
        const lines = [];
        const x0 = groupX(it);
        if (it.layout === 'horizontal') {
          let line = [], x = x0;
          for (const o of opts) {
            const ow = radioW(o);
            if (line.length && x + ow > w - 30) { lines.push(line); line = []; x = x0; }
            line.push({ o, x });
            x += ow + S.RADIO_GAP;
          }
          if (line.length) lines.push(line);
        } else {
          for (const o of opts) lines.push([{ o, x: x0 }]);
        }
        rows.push({ it, t, y: cy, lines });
        cy += Math.max(1, lines.length) * S.rowH;
      } else if (t === 'pushbutton') {
        rows.push({ it, t, y: cy });
        cy += S.BTN_ROW_H;
      } else {
        rows.push({ it, t, y: cy });
        cy += S.rowH;
      }
    } };
    place(b.items);
    const h = cy - top + S.BLOCK_PAD_BOTTOM;
    placed.push({ label: b.label, top, h, rows });
    y = top + h + (S.BLOCK_GAP - 20);
  }
  const legendY = y + 24;
  const h = legendY + 16;
  return { L, toolbar, blocks: placed, w, h, inputX, sepX, highX, rangeDropX, rangeNoteX, legendY, titleH };
}

export function renderSelectionScreenSVG({ theme, ...rest } = {}) {
  const restore = useTheme(theme);
  try { return selectionScreenSvg(rest); } finally { restore(); }
}

function selectionScreenSvg({ lang = 'ko', ...selection } = {}) {
  const lay = layoutSelectionScreen(selection, lang);
  const T = TH || SIGNATURE;
  const sig = T.flat;
  const { L, w, h, inputX, sepX, highX, rangeDropX, rangeNoteX, legendY } = lay;
  const S = SEL;
  // User text inside at() templates escapes '{' so it can never collide with the {Y}/{B} placeholders.
  const xmlT = (s) => xml(s).replace(/\{/g, '&#123;');
  // Long defaults are truncated with '…' so they never spill out of the box into the note.
  const fit = (v) => {
    let out = '';
    for (const ch of String(v)) {
      if (approxTextWidthPx(out + ch + '…') > S.BOX_W - 8) return out + '…';
      out += ch;
    }
    return out;
  };
  const box = (x, val) => (sig
    ? `<rect x="${x}" y="{Y}" width="${S.BOX_W}" height="16" fill="${T.inputFill}" stroke="${T.inputLine}"/>`
    : `<rect x="${x}" y="{Y}" width="${S.BOX_W}" height="16" fill="#FFFFFF" stroke="#9AA7B4" rx="2"/>`)
    + (val != null && val !== '' ? `<text x="${x + 4}" y="{B}" fill="${sig ? T.ink : '#555'}">${xmlT(fit(val))}</text>` : '');
  const drop = (x) => `<rect x="${x}" y="{Y}" width="16" height="16" fill="${sig ? T.dropFill : '#E7EEF5'}" stroke="${sig ? T.inputLine : '#9AA7B4'}" rx="${sig ? 0 : 2}"/><text x="${x + 8}" y="{B}" text-anchor="middle">▼</text>`;
  const note = (x, n) => (n ? `<text x="${x}" y="{B}" fill="${sig ? T.muted : '#666'}">${xmlT(n)}</text>` : '');
  const at = (s, base) => s.replace(/\{Y\}/g, String(base - 12)).replace(/\{B\}/g, String(base));

  // Toolbar (application toolbar buttons on the selection screen).
  let tbSvg = '';
  if (lay.toolbar.length) {
    let x = 14;
    const ty = lay.titleH;
    const parts = [sig
      ? `<rect x="0" y="${ty}" width="${w}" height="${S.TOOLBAR_H}" fill="${T.toolbar}"/><line x1="0" y1="${ty + S.TOOLBAR_H}" x2="${w}" y2="${ty + S.TOOLBAR_H}" stroke="${T.toolbarLine}"/>`
      : `<rect x="0" y="${ty}" width="${w}" height="${S.TOOLBAR_H}" fill="#EEF3F8" stroke="#C9D6E3"/>`];
    for (const t of lay.toolbar) {
      const label = toolbarText(t);
      const bw = approxTextWidthPx(label) + 24;
      // Signature application-toolbar buttons are flat: text (and icon) without a frame.
      parts.push(anchored(anchorKey('tb', t?.code || label), sig
        ? `<rect x="${x}" y="${ty + 5}" width="${bw}" height="20" fill="none"/><text x="${x + bw / 2}" y="${ty + 19}" text-anchor="middle" fill="${T.ink}">${xml(label)}</text>`
        : `<rect x="${x}" y="${ty + 5}" width="${bw}" height="20" rx="3" fill="#FFFFFF" stroke="#9AA7B4"/><text x="${x + bw / 2}" y="${ty + 19}" text-anchor="middle">${xml(label)}</text>`));
      x += bw + 10;
    }
    tbSvg = parts.join('');
  }

  const rowSvg = ({ it, t, y, lines, h: frameH }) => {
    if (t === 'frame') {
      const fw = w - 2 * S.FRAME_X;
      if (sig) {
        // A nested group box: the same header strip as a block, inset.
        const head = it.label
          ? `<rect x="${S.FRAME_X}" y="${y + 4}" width="${fw}" height="16" fill="${T.frameHead}"/>`
            + `<text x="${S.FRAME_X + 8}" y="${y + 16}" font-size="11.5" fill="${T.ink}">${xml(it.label)}</text>`
          : '';
        return head + `<rect x="${S.FRAME_X}" y="${y + 4}" width="${fw}" height="${frameH - 4}" fill="none" stroke="${T.frameLine}"/>`;
      }
      const label = it.label
        ? `<rect x="${S.FRAME_X + 10}" y="${y - 3}" width="${approxTextWidthPx(it.label) + 14}" height="14" fill="#FFFFFF"/>`
          + `<text x="${S.FRAME_X + 17}" y="${y + 8}" font-size="11.5" font-weight="700" fill="#24598F">${xml(it.label)}</text>`
        : '';
      return `<rect x="${S.FRAME_X}" y="${y + 4}" width="${fw}" height="${frameH - 4}" rx="5" fill="none" stroke="#9DBBD6"/>${label}`;
    }
    const base = y + S.rowH - 6;
    const star = it.required ? `<text x="25" y="${base}" fill="#B00020" font-weight="700">*</text>` : '';
    if (t === 'range') {
      const label = `<text x="${S.LABEL_X}" y="${base}">${xml(selLabelText(it))}</text>`;
      // NO-EXTENSION removes the multiple-selection button.
      if (it.noIntervals) {
        const dx = inputX + S.BOX_W + 2;
        return star + label + at(box(inputX, it.default)
          + (it.noExtension ? note(dx + 12, it.note) : drop(dx) + note(dx + 28, it.note)), base);
      }
      return star + label + at(
        box(inputX, it.default) + `<text x="${sepX}" y="{B}" text-anchor="middle">~</text>`
        + box(highX, it.defaultHigh) + (it.noExtension ? '' : drop(rangeDropX)) + note(rangeNoteX, it.note), base);
    }
    if (t === 'checkbox') {
      const text = selLabelText(it);
      // labelLeft: COMMENT … FOR FIELD before the checkbox → text in the label column, box at the input column.
      const bx = it.labelLeft ? inputX : S.LABEL_X;
      const mark = it.checked
        ? `<path d="M${bx + 2},${base - 4} l3,3 l6,-7" fill="none" stroke="#1F4E79" stroke-width="1.6"/>` : '';
      const box12 = `<rect x="${bx}" y="${base - 10}" width="12" height="12" fill="#FFF" stroke="#555"/>${mark}`;
      if (it.labelLeft) {
        return `<text x="${S.LABEL_X}" y="${base}">${xml(text)}</text>` + box12
          + at(note(inputX + 30, it.note), base);
      }
      return box12
        + `<text x="${S.LABEL_X + 20}" y="${base}">${xml(text)}</text>`
        + at(note(S.LABEL_X + 40 + approxTextWidthPx(text), it.note), base);
    }
    if (isChoiceGroup(t)) {
      const opts = it.options || [];
      const radio = t === 'radioGroup';
      const selIdx = Math.max(0, opts.findIndex(o => o?.selected));
      let lastBase = base, lastEnd = S.LABEL_X;
      const head = it.label ? `<text x="${S.LABEL_X}" y="${base}">${xml(it.label)}</text>` : '';
      const svg = (lines || []).map((line, li) => {
        const lb = y + li * S.rowH + S.rowH - 6;
        return line.map(({ o, x }) => {
          const text = selLabelText(o);
          lastBase = lb; lastEnd = x + 20 + approxTextWidthPx(text);
          const mark = radio
            ? `<circle cx="${x + 6}" cy="${lb - 4}" r="6" fill="#FFF" stroke="#555"/>`
              + (opts.indexOf(o) === selIdx ? `<circle cx="${x + 6}" cy="${lb - 4}" r="3" fill="#333"/>` : '')
            : `<rect x="${x}" y="${lb - 10}" width="12" height="12" fill="#FFF" stroke="#555"/>`
              + (o.checked ? `<path d="M${x + 2},${lb - 4} l3,3 l6,-7" fill="none" stroke="#1F4E79" stroke-width="1.6"/>` : '');
          return anchored(anchorKey('sel', o.name), mark + `<text x="${x + 18}" y="${lb}">${xml(text)}</text>`);
        }).join('');
      }).join('');
      return head + svg + at(note(lastEnd + 20, it.note), lastBase);
    }
    if (t === 'pushbutton') {
      const text = String(it.label ?? '');
      const bw = Math.max(120, approxTextWidthPx(text) + 40);
      const by = y + 4;
      const face = sig
        ? (() => { const id = gradId('selpb'); return `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${T.pushTop}"/><stop offset="1" stop-color="${T.pushBot}"/></linearGradient></defs>`
          + `<rect x="${S.LABEL_X}" y="${by}" width="${bw}" height="20" rx="2" fill="url(#${id})" stroke="${T.pushLine}"/>`; })()
        : `<rect x="${S.LABEL_X}" y="${by}" width="${bw}" height="20" rx="3" fill="#FCE9A0" stroke="#C9A646"/>`;
      return face
        + `<text x="${S.LABEL_X + bw / 2}" y="${by + 14}" text-anchor="middle">${xml(text)}</text>`
        + (it.note ? `<text x="${S.LABEL_X + bw + 14}" y="${by + 14}" fill="#666">${xml(it.note)}</text>` : '');
    }
    if (t === 'comment') {
      return `<text x="${S.LABEL_X}" y="${base}" fill="${sig ? T.ink : '#444'}">${xml(it.text ?? it.label ?? '')}</text>`;
    }
    // 'param' (PARAMETERS) — no multiple-selection button on a real screen.
    const label = `<text x="${S.LABEL_X}" y="${base}">${xml(selLabelText(it))}</text>`;
    return star + label + at(box(inputX, it.default) + note(inputX + S.BOX_W + 14, it.note), base);
  };

  const blockSvg = lay.blocks.map(b => {
    if (sig) {
      // Signature group box: square frame with a header strip carrying the title.
      const head = b.label
        ? anchored(anchorKey('block', b.label), `<rect x="10" y="${b.top}" width="${w - 20}" height="18" fill="${T.frameHead}"/>`
          + `<text x="18" y="${b.top + 13}" fill="${T.ink}">${xml(b.label)}</text>`)
        : '';
      const box = `<rect x="10" y="${b.top}" width="${w - 20}" height="${b.h}" fill="none" stroke="${T.frameLine}"/>`;
      const rows = b.rows.map(r => anchored(r.t === 'frame' ? anchorKey('frame', r.it.label) : selAnchor(r.it), rowSvg(r))).join('');
      return head + box + rows;
    }
    const frame = `<rect x="10" y="${b.top}" width="${w - 20}" height="${b.h}" rx="8" fill="#FFFFFF" stroke="#3E7DB3" stroke-width="1.3" filter="url(#imgsh)"/>`
      + (b.label
        ? anchored(anchorKey('block', b.label),
          `<rect x="28" y="${b.top - 9}" width="${Math.max(70, approxTextWidthPx(b.label) + 46)}" height="18" rx="4" fill="#DCE7F1" stroke="#9DBBD6"/>`
          + `<text x="38" y="${b.top + 4}" font-weight="700" fill="#24598F">◆ ${xml(b.label)}</text>`)
        : '');
    const rows = b.rows.map(r => anchored(r.t === 'frame' ? anchorKey('frame', r.it.label) : selAnchor(r.it), rowSvg(r))).join('');
    return frame + rows;
  }).join('\n');

  // Dynamic legend — only items that apply to this spec.
  const all = lay.blocks.flatMap(b => b.rows.map(r => r));
  const ranges = all.filter(r => r.t === 'range');
  const legendParts = [];
  if (all.some(r => r.it.required)) legendParts.push(`<tspan fill="#B00020" font-weight="700">*</tspan> ${xml(L.required)}`);
  if (ranges.some(r => !r.it.noExtension)) legendParts.push(xml(L.dropdown));
  if (ranges.some(r => !r.it.noIntervals)) legendParts.push(xml(L.range));
  const legendSvg = legendParts.length
    ? `<text x="25" y="${legendY}" fill="#555" font-size="11">${legendParts.join(' · ')}</text>`
    : '';

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(w * RENDER_SCALE)}" height="${Math.round(h * RENDER_SCALE)}" viewBox="0 0 ${w} ${h}" font-family="Arial,sans-serif" font-size="12">
<defs>${IMG_SHADOW}</defs>
<rect width="${w}" height="${h}" fill="${sig ? T.page : '#FFF'}"/>
${lay.titleH ? anchored('title', sig ? sigTitleBar(gradId('seltitle'), 0, 0, w, lay.titleH, selection.title)
    : `<rect x="0" y="0" width="${w}" height="${lay.titleH}" fill="#1F4E79"/><text x="12" y="${lay.titleH / 2 + 5}" font-size="13" font-weight="700" fill="#FFF">${xml(selection.title)}</text>`) : ''}
${tbSvg}
${blockSvg}
${legendSvg}
</svg>`;
}

/**
 * Schema lint for image-spec.selection — returns human-readable warnings.
 * The legacy shape cannot express pushbuttons, radio groups or more than two
 * blocks, so writers silently flattened them (radios drawn as checkboxes).
 */
export function selectionSchemaWarnings(selection) {
  if (!selection) return [];
  const warns = [];
  const hasBlocks = Array.isArray(selection.blocks) && selection.blocks.length > 0;
  if (!hasBlocks && (selection.fields?.length || selection.optionFields?.length)) {
    warns.push('selection uses the legacy fields/optionFields shape — pushbuttons, radio groups and multiple blocks cannot be drawn. Use selection.blocks[] (skills/program-to-spec/selection-schema.md).');
    const radios = (selection.optionFields || []).filter(f => !f.type && /^R_/i.test(f.name || '')).map(f => f.name);
    if (radios.length) warns.push(`optionFields ${radios.join(', ')} look like RADIOBUTTONs but render as checkboxes — use a { type: "radioGroup" } item.`);
  }
  const known = new Set(['param', 'range', 'checkbox', 'checkboxGroup', 'radioGroup', 'pushbutton', 'comment', 'frame']);
  const check = (items) => { for (const it of (Array.isArray(items) ? items : [])) {
    if (it?.type && !known.has(it.type)) warns.push(`unknown selection item type "${it.type}" (${it.name || it.label || '?'}) — rendered as a plain parameter.`);
    if (isChoiceGroup(it?.type) && !(it.options || []).length) warns.push(`${it.type} ${it.group || it.label || '?'} has no options.`);
    if (it?.type === 'frame') {
      if (!(it.items || []).length) warns.push(`frame "${it.label || '?'}" has no items.`);
      check(it.items);
    }
  } };
  for (const b of (selection.blocks || [])) check(b?.items);
  return warns;
}

/**
 * Final SVG dimensions for a selection-screen spec — shares
 * layoutSelectionScreen() with the renderer so renderScreenImages() can size
 * the headless browser viewport without duplicating formulas.
 */
export function selectionScreenMetrics(selection = {}) {
  const { w, h } = layoutSelectionScreen(selection, selection.lang || 'ko');
  return { width: Math.round(w * RENDER_SCALE), height: Math.round(h * RENDER_SCALE) };
}

/**
 * columns: [{ name, header, width?, align?: 'left'|'center'|'end', hotspot?, editable? }]
 * sampleRows: [{ [colName]: value, _status?: '●'|'○'|'◉', _locked?: boolean }]
 *
 * `lang` controls the bottom legend text ('ko' | 'en' | 'ja'). The legend
 * items are also **auto-derived** from the actual spec — if no column has
 * `hotspot: true`, the Hotspot item is omitted; if no column has
 * `editable: true`, the Editable item is omitted; if no `_status` column
 * exists (and no sampleRow sets `_status`), the traffic-light items are
 * omitted. When nothing applies, the legend row is skipped entirely and
 * the SVG height shrinks by ~30 px. This stops the renderer from telling
 * readers that a program has features it does not actually have.
 */
const ALV_LEGEND_PAD = 44;
const ALV_PLAIN_PAD = 16;
const ALV_HEADER_PAD = 12, ALV_AUTO_COL_MAX = 120;
const LAMP_FILL = { red: '#D64545', yellow: '#E0A800', green: '#2E9E4F' };

// Bold 12px header text is ~10% wider than the regular-weight estimate.
const alvHeaderPx = (c) => Math.ceil(approxTextWidthPx(c.header || c.name) * 1.1);
/**
 * A column's drawn width: its `width` (default 100), widened up to what its
 * header needs — but never past ALV_AUTO_COL_MAX, so a long header cannot push
 * the grid past its cap; alvHeaderText() shortens such a header instead.
 * A narrow `width` used to let the header run into its neighbours.
 */
function alvColW(c) {
  const w = Number(c.width) || 100;
  return Math.max(w, Math.min(alvHeaderPx(c) + ALV_HEADER_PAD, ALV_AUTO_COL_MAX));
}
const alvHeaderText = (c) => fitLabel(c.header || c.name, Math.max(12, alvColW(c) - ALV_HEADER_PAD) / 1.1);

export function renderAlvLayoutSVG({ theme, ...rest } = {}) {
  const restore = useTheme(theme);
  try { return alvLayoutSvg(rest); } finally { restore(); }
}

function alvLayoutSvg({ columns = [], sampleRows = [], maxRows = 3, lang = 'ko' } = {}) {
  const L = legendFor(lang);
  const T = TH || SIGNATURE;
  const sig = T.flat;
  const rows = sampleRows.slice(0, Math.max(1, Math.min(maxRows, 5)));
  const totalW = columns.reduce((s, c) => s + alvColW(c), 0) + 20;
  // No upper cap: a capped canvas cut off the columns past it without a word.
  const w = Math.max(900, totalW);
  const rowH = 24;
  const headerH = 22;
  // Spec-driven legend feature detection — only include items that apply.
  const hasStatus   = columns.some(c => c.name === '_status') || rows.some(r => r && r._status);
  const hasHotspot  = columns.some(c => c.hotspot);
  const hasEditable = columns.some(c => c.editable);
  const hasLegend   = hasStatus || hasHotspot || hasEditable;
  // The legend's baseline sits 30 px under the grid; 44 leaves room for its
  // descenders. (It was 80, which left a band of empty space under every grid.)
  const legendPad   = hasLegend ? ALV_LEGEND_PAD : ALV_PLAIN_PAD;
  const h = 10 + headerH + rows.length * rowH + legendPad;

  let x = 10;
  const colX = columns.map(c => { const left = x; x += alvColW(c); return left; });
  const gridRight = x;

  const headerCells = columns.map((c, i) => {
    const cx = colX[i] + alvColW(c) / 2;
    const text = sig
      ? `<text x="${cx}" y="${10 + headerH - 7}" text-anchor="middle" fill="${T.ink}">${xml(alvHeaderText(c))}</text>`
      : `<text x="${cx}" y="${10 + headerH - 7}" text-anchor="middle" font-weight="700" fill="#FFFFFF">${xml(alvHeaderText(c))}</text>`;
    // The unfilled rect gives the anchor the whole header cell as its box.
    return anchored(anchorKey('col', c.name), `<rect x="${colX[i]}" y="10" width="${alvColW(c)}" height="${headerH}" fill="none"/>${text}`);
  }).join('');

  const sepLines = sig
    // Signature: every cell is ruled, and the header has its own darker separators.
    ? colX.slice(1).map(lx => `<line x1="${lx}" y1="10" x2="${lx}" y2="${10 + headerH}" stroke="${T.gridLine}"/>`
        + `<line x1="${lx}" y1="${10 + headerH}" x2="${lx}" y2="${10 + headerH + rows.length * rowH}" stroke="${T.cellLine}"/>`).join('')
      + rows.slice(1).map((_, i) => `<line x1="10" y1="${10 + headerH + (i + 1) * rowH}" x2="${gridRight}" y2="${10 + headerH + (i + 1) * rowH}" stroke="${T.cellLine}"/>`).join('')
    : colX.slice(1).map(lx =>
    `<line x1="${lx}" y1="${10 + headerH}" x2="${lx}" y2="${10 + headerH + rows.length * rowH}" stroke="#C8D4E2"/>`).join('');

  const dataRows = rows.map((r, rIdx) => {
    const y = 10 + headerH + rIdx * rowH;
    const bg = r._locked ? '#F0F5FA' : (rIdx % 2 === 1 ? '#F5F9FC' : '#FFF');
    // Signature: no zebra; key columns (`key: true`) are tinted like SAP's key fields.
    const bandBg = sig
      ? columns.map((c, ci) => (c.key ? `<rect x="${colX[ci]}" y="${y}" width="${alvColW(c)}" height="${rowH}" fill="${T.keyCell}"/>` : '')).join('')
      : rIdx % 2 === 1 || r._locked
        ? `<rect x="10" y="${y}" width="${gridRight - 10}" height="${rowH}" fill="${bg}"/>` : '';
    const cells = columns.map((c, ci) => {
      const cx = colX[ci] + alvColW(c) / 2;
      const leftX = colX[ci] + 8, rightX = colX[ci] + alvColW(c) - 8;
      const cy = y + rowH - 8;
      const val = r[c.name];
      const statusFill = { '●': '#D4A017', '○': '#C0392B', '◉': '#1E8449' };
      if (c.name === '_status' || c.editable) {
        if (c.editable) {
          const editBg = r._locked ? '#E5E5E5' : sig ? T.editFill : '#FFF6C8';
          const editStroke = r._locked ? '#999' : sig ? T.editLine : '#A67F25';
          return `<rect x="${colX[ci] + 2}" y="${y + 3}" width="${alvColW(c) - 4}" height="${rowH - 6}" fill="${editBg}" stroke="${editStroke}"/>`
            + (val !== undefined ? `<text x="${rightX}" y="${cy}" text-anchor="end" font-family="monospace" fill="${r._locked ? '#888' : '#000'}">${xml(val)}</text>` : '');
        }
      }
      if (val === undefined || val === null || val === '') return '';
      const strVal = String(val);
      if (c.name === '_status') {
        return `<text x="${cx}" y="${cy}" text-anchor="middle" fill="${statusFill[strVal] || '#555'}" font-weight="700">${xml(strVal)}</text>`;
      }
      // Traffic-light / LED icon columns (ICON_RED_LIGHT, ICON_LED_GREEN …): a
      // cell whose value is just red / yellow / green is drawn as the lamp.
      const lamp = LAMP_FILL[strVal.toLowerCase()];
      if (lamp) {
        return `<circle cx="${cx}" cy="${cy - 4}" r="6" fill="${lamp}" stroke="#FFFFFF" stroke-width="1"/>`;
      }
      // A value wider than its column is cut with '…' — it never runs into the next column.
      const fitted = fitLabel(strVal, alvColW(c) - 12);
      if (c.hotspot) {
        return `<text x="${cx}" y="${cy}" text-anchor="middle" font-family="monospace" fill="${sig ? T.link : '#1F5AA0'}" text-decoration="underline">${xml(fitted)}</text>`;
      }
      const anchor = c.align === 'end' ? 'end' : (c.align === 'left' ? 'start' : 'middle');
      const tx = anchor === 'end' ? rightX : anchor === 'start' ? leftX : cx;
      const fam = /^[\d.,\-]+$/.test(strVal) ? 'monospace' : 'Arial,sans-serif';
      return `<text x="${tx}" y="${cy}" text-anchor="${anchor}" font-family="${fam}">${xml(fitted)}</text>`;
    }).join('');
    return bandBg + cells;
  }).join('');

  const legendY = 10 + headerH + rows.length * rowH + 30;

  const legendParts = [];
  if (hasStatus) {
    legendParts.push(
      `<tspan fill="#1E8449" font-weight="700">◉</tspan> ${xml(L.status_done)}`,
      `<tspan fill="#D4A017" font-weight="700">●</tspan> ${xml(L.status_partial)}`,
      `<tspan fill="#C0392B" font-weight="700">○</tspan> ${xml(L.status_open)}`,
    );
  }
  if (hasHotspot)  legendParts.push(`<tspan fill="#1F5AA0" text-decoration="underline">${xml(L.hotspot_text)}</tspan> ${xml(L.hotspot_label)}`);
  if (hasEditable) legendParts.push(`<tspan>${xml(sig ? L.editable_cell_white : L.editable_cell)}</tspan> ${xml(L.editable_label)}`);
  const legendSvg = hasLegend
    ? `<text x="10" y="${legendY}" font-size="11" fill="#555">${legendParts.join(' · ')}</text>`
    : '';

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(w * RENDER_SCALE)}" height="${Math.round(h * RENDER_SCALE)}" viewBox="0 0 ${w} ${h}" font-family="Arial,sans-serif" font-size="12">
${sig ? (() => {
  const gid = gradId('alvhead');
  const gh = headerH + rows.length * rowH;
  return `<defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${T.gridHeadTop}"/><stop offset="1" stop-color="${T.gridHeadBot}"/></linearGradient></defs>
<rect width="${w}" height="${h}" fill="${T.page}"/>
<rect x="10" y="10" width="${gridRight - 10}" height="${gh}" fill="${T.cell}"/>
<rect x="10" y="10" width="${gridRight - 10}" height="${headerH}" fill="url(#${gid})"/>
${headerCells}
${dataRows}
${sepLines}
<line x1="10" y1="${10 + headerH}" x2="${gridRight}" y2="${10 + headerH}" stroke="${T.gridLine}"/>
<rect x="10" y="10" width="${gridRight - 10}" height="${gh}" fill="none" stroke="${T.gridLine}"/>`;
})() : `<defs>${IMG_SHADOW}</defs>
<rect width="${w}" height="${h}" fill="#FFF"/>
<rect x="10" y="10" width="${gridRight - 10}" height="${headerH + rows.length * rowH}" rx="7" fill="#FFFFFF" stroke="#C8D4E2" filter="url(#imgsh)"/>
<path d="${roundedTopRectPath(10, 10, gridRight - 10, headerH, 7)}" fill="#2E6FB0" stroke="#24598F" stroke-width="1.1"/>
${headerCells}
${dataRows}
${sepLines}
<rect x="10" y="10" width="${gridRight - 10}" height="${headerH + rows.length * rowH}" rx="7" fill="none" stroke="#C8D4E2"/>`}
${legendSvg}
</svg>`;
}

/**
 * ALV layout dimensions — mirrors the formulas in renderAlvLayoutSVG so
 * callers (renderScreenImages) can size the headless browser viewport
 * without duplicating the feature-detection logic.
 */
export function alvLayoutMetrics({ columns = [], sampleRows = [], maxRows = 3 } = {}) {
  const rows = sampleRows.slice(0, Math.max(1, Math.min(maxRows, 5)));
  const totalW = columns.reduce((s, c) => s + alvColW(c), 0) + 20;
  const w = Math.max(900, totalW);
  const hasStatus   = columns.some(c => c.name === '_status') || rows.some(r => r && r._status);
  const hasHotspot  = columns.some(c => c.hotspot);
  const hasEditable = columns.some(c => c.editable);
  const legendPad   = (hasStatus || hasHotspot || hasEditable) ? ALV_LEGEND_PAD : ALV_PLAIN_PAD;
  const h = 10 + 22 + rows.length * 24 + legendPad;
  return { width: Math.round(w * RENDER_SCALE), height: Math.round(h * RENDER_SCALE) };
}

// ──────────────────────────────────────────────────────────────
// Process flow chart renderer (v11)
// ──────────────────────────────────────────────────────────────

/**
 * Render PROCESS_FLOW items array as a vertical flowchart SVG.
 * items: string[] — same format as PROCESS_FLOW constant:
 *   plain text → process box (rectangle)
 *   '?' prefix → decision (diamond shape, yellow fill)
 *   '!' prefix → terminal (rounded rectangle, gray fill)
 * opts: { lang, heading, width? }
 */
// CJK-aware text wrapping for process flow boxes.
// Korean / Chinese / Japanese chars take ~2x width of ASCII at 12px Arial.
// Returns lines that fit within `maxPx` visual pixels per line.
function wrapTextPx(text, maxPx, charPx = 7) {
  const str = String(text ?? '');
  const charWidth = (ch) => {
    const cp = ch.codePointAt(0);
    if ((cp >= 0x1100 && cp <= 0x11FF) || (cp >= 0x2E80 && cp <= 0x303F) ||
        (cp >= 0x3040 && cp <= 0x30FF) || (cp >= 0x3400 && cp <= 0x9FFF) ||
        (cp >= 0xAC00 && cp <= 0xD7AF) || (cp >= 0xFF00 && cp <= 0xFFEF) ||
        cp >= 0x1F000) {
      return charPx * 1.8;
    }
    return charPx;
  };
  const lines = [];
  let cur = '', curW = 0;
  // Split on spaces but allow breaking at every char for CJK.
  const tokens = str.split(/(\s+)/);
  for (const tok of tokens) {
    if (!tok) continue;
    const tokW = [...tok].reduce((s, ch) => s + charWidth(ch), 0);
    if (curW + tokW <= maxPx) {
      cur += tok;
      curW += tokW;
    } else if (tokW > maxPx) {
      // Token itself is too long — char-by-char break
      if (cur) { lines.push(cur); cur = ''; curW = 0; }
      for (const ch of tok) {
        const cw = charWidth(ch);
        if (curW + cw > maxPx) {
          if (cur) lines.push(cur);
          cur = ch; curW = cw;
        } else {
          cur += ch; curW += cw;
        }
      }
    } else {
      if (cur) lines.push(cur);
      cur = tok.replace(/^\s+/, ''); // drop leading whitespace on new line
      curW = [...cur].reduce((s, ch) => s + charWidth(ch), 0);
    }
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [''];
}

// Compute the height a label needs given its wrap lines.
function labelLinesAndHeight(label, boxW, kind) {
  // Padding inside the box: leave 24px each side for process, 60px for diamond (tapered)
  const padX = kind === 'decision' ? 60 : 24;
  const maxLineW = boxW - padX * 2;
  const lines = wrapTextPx(label, maxLineW);
  return lines;
}

export function renderProcessFlowSVG(items = [], { lang = 'ko', heading = null, width = 760, orientation = 'vertical' } = {}) {
  heading = heading || legendFor(lang).flow_heading;
  if (orientation === 'horizontal') {
    return renderProcessFlowHorizontalSVG(items, { lang, heading });
  }
  const BOX_W = 680;
  const BOX_H_MIN = 38;
  const TERM_H_MIN = 38;
  const DIAMOND_H_MIN = 60;
  const LINE_H = 18;          // px per text line
  const PAD_TOP = 48;
  const PAD_BOT = 28;
  const ARROW_H = 30;
  const LEFT = (width - BOX_W) / 2;
  const BLUE = '#0A4F8C';
  const YELLOW = '#FFFDE7';
  const GRAY_FILL = '#EFEFEF';

  let y = PAD_TOP;
  const parts = [];

  // Heading row
  parts.push(`<text x="${width / 2}" y="${y - 16}" text-anchor="middle" font-size="15" font-weight="700" fill="${BLUE}">${xml(heading)}</text>`);

  items.forEach((raw, i) => {
    const txt = String(raw ?? '');
    const isDecision = /^\?\s*/.test(txt);
    const isTerminal = /^!\s*/.test(txt);
    const label = isDecision ? txt.replace(/^\?\s*/, '')
                 : isTerminal ? txt.replace(/^!\s*/, '')
                 : txt;
    const kind = isDecision ? 'decision' : isTerminal ? 'terminal' : 'process';
    const lines = labelLinesAndHeight(label, BOX_W, kind);
    const lineCount = lines.length;
    const textBlockH = lineCount * LINE_H;

    if (isDecision) {
      const boxH = Math.max(DIAMOND_H_MIN, textBlockH + 28);
      const cx = width / 2, cy = y + boxH / 2;
      const dx = BOX_W / 2, dy = boxH / 2;
      parts.push(`<polygon points="${cx},${cy - dy} ${cx + dx},${cy} ${cx},${cy + dy} ${cx - dx},${cy}" fill="${YELLOW}" stroke="${BLUE}" stroke-width="1.6"/>`);
      const startY = cy - ((lineCount - 1) * LINE_H) / 2 + 5;
      lines.forEach((line, li) => {
        parts.push(`<text x="${cx}" y="${startY + li * LINE_H}" text-anchor="middle" font-size="12" fill="#222">${xml(line)}</text>`);
      });
      y += boxH;
    } else if (isTerminal) {
      const boxH = Math.max(TERM_H_MIN, textBlockH + 16);
      parts.push(`<rect x="${LEFT}" y="${y}" width="${BOX_W}" height="${boxH}" rx="${boxH / 2}" fill="${GRAY_FILL}" stroke="${BLUE}" stroke-width="1.6"/>`);
      const startY = y + boxH / 2 - ((lineCount - 1) * LINE_H) / 2 + 5;
      lines.forEach((line, li) => {
        parts.push(`<text x="${width / 2}" y="${startY + li * LINE_H}" text-anchor="middle" font-size="12" font-weight="700" fill="${BLUE}">${xml(line)}</text>`);
      });
      y += boxH;
    } else {
      const boxH = Math.max(BOX_H_MIN, textBlockH + 16);
      parts.push(`<rect x="${LEFT}" y="${y}" width="${BOX_W}" height="${boxH}" fill="#FFFFFF" stroke="${BLUE}" stroke-width="1.6"/>`);
      const startY = y + boxH / 2 - ((lineCount - 1) * LINE_H) / 2 + 5;
      lines.forEach((line, li) => {
        parts.push(`<text x="${width / 2}" y="${startY + li * LINE_H}" text-anchor="middle" font-size="12" fill="#222">${xml(line)}</text>`);
      });
      y += boxH;
    }

    // Arrow between items
    if (i < items.length - 1) {
      const arrowX = width / 2;
      parts.push(`<line x1="${arrowX}" y1="${y}" x2="${arrowX}" y2="${y + ARROW_H - 8}" stroke="${BLUE}" stroke-width="1.6"/>`);
      parts.push(`<polygon points="${arrowX - 7},${y + ARROW_H - 10} ${arrowX + 7},${y + ARROW_H - 10} ${arrowX},${y + ARROW_H}" fill="${BLUE}"/>`);
      y += ARROW_H;
    }
  });

  const totalH = y + PAD_BOT;
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(width * RENDER_SCALE)}" height="${Math.round(totalH * RENDER_SCALE)}" viewBox="0 0 ${width} ${totalH}" font-family="Arial,sans-serif" font-size="12">
<rect width="${width}" height="${totalH}" fill="#FFF"/>
${parts.join('\n')}
</svg>`;
}

export function processFlowMetrics(items = [], { width = 760, orientation = 'vertical' } = {}) {
  if (orientation === 'horizontal') {
    return processFlowHorizontalMetrics(items);
  }
  const BOX_W = 680;
  const BOX_H_MIN = 38, TERM_H_MIN = 38, DIAMOND_H_MIN = 60;
  const LINE_H = 18, ARROW_H = 30, PAD_TOP = 48, PAD_BOT = 28;
  let h = PAD_TOP;
  items.forEach((raw, i) => {
    const txt = String(raw ?? '');
    const isDecision = /^\?\s*/.test(txt);
    const isTerminal = /^!\s*/.test(txt);
    const label = isDecision ? txt.replace(/^\?\s*/, '')
                 : isTerminal ? txt.replace(/^!\s*/, '')
                 : txt;
    const kind = isDecision ? 'decision' : isTerminal ? 'terminal' : 'process';
    const lines = labelLinesAndHeight(label, BOX_W, kind);
    const textBlockH = lines.length * LINE_H;
    if (isDecision) h += Math.max(DIAMOND_H_MIN, textBlockH + 28);
    else if (isTerminal) h += Math.max(TERM_H_MIN, textBlockH + 16);
    else h += Math.max(BOX_H_MIN, textBlockH + 16);
    if (i < items.length - 1) h += ARROW_H;
  });
  h += PAD_BOT;
  return { width: Math.round(width * RENDER_SCALE), height: Math.round(h * RENDER_SCALE) };
}

// ──────────────────────────────────────────────────────────────
// Horizontal Process Flow renderer (xlsx embed — sheet4 anchor B19).
//
// Why horizontal: spec readers (PM / consultant) need to grasp the end-to-end
// flow at a glance. A tall vertical chart forces them to scroll the
// "Processing Logic" sheet; a horizontal chart fits one Excel viewport and
// keeps the whole flow visible without scrolling.
//
// Box width is dynamic per label (min 150, max 220) so longer step labels
// don't get aggressively truncated. The chart stays on ONE row — wrapping
// is intentionally not introduced; Excel scrolls horizontally if many steps.
// User guidance (2026-05-24): "타이트하지 않게 가시성 우선".
// ──────────────────────────────────────────────────────────────

const PF_H_BOX_W_MIN = 150;
const PF_H_BOX_W_MAX = 220;
const PF_H_BOX_H = 78;
const PF_H_ARROW_W = 28;
const PF_H_PAD_X = 28;
const PF_H_PAD_TOP = 50;
const PF_H_PAD_BOT = 24;
const PF_H_LINE_H = 18;

function pfHorizontalBoxWidth(label) {
  const innerMax = PF_H_BOX_W_MAX - 24;
  const oneLine = wrapTextPx(label, innerMax);
  if (oneLine.length === 1) {
    const w = approxTextWidthPx(oneLine[0], 12) + 32;
    return Math.max(PF_H_BOX_W_MIN, Math.min(PF_H_BOX_W_MAX, Math.round(w)));
  }
  return PF_H_BOX_W_MAX;
}

function pfHorizontalLayout(items) {
  const boxes = items.map(raw => {
    const txt = String(raw ?? '');
    const isDecision = /^\?\s*/.test(txt);
    const isTerminal = /^!\s*/.test(txt);
    const label = isDecision ? txt.replace(/^\?\s*/, '')
                 : isTerminal ? txt.replace(/^!\s*/, '')
                 : txt;
    const kind = isDecision ? 'decision' : isTerminal ? 'terminal' : 'process';
    const boxW = pfHorizontalBoxWidth(label);
    const lines = wrapTextPx(label, boxW - (kind === 'decision' ? 40 : 24));
    return { kind, label, boxW, lines };
  });
  let totalW = PF_H_PAD_X * 2;
  boxes.forEach((b, i) => {
    totalW += b.boxW;
    if (i < boxes.length - 1) totalW += PF_H_ARROW_W;
  });
  return { boxes, totalW };
}

export function renderProcessFlowHorizontalSVG(items = [], { lang = 'ko', heading = null } = {}) {
  heading = heading || legendFor(lang).flow_heading;
  const BLUE = '#0A4F8C';
  const YELLOW = '#FFFDE7';
  const GRAY_FILL = '#EFEFEF';
  const { boxes, totalW } = pfHorizontalLayout(items);
  const width = totalW;
  const totalH = PF_H_PAD_TOP + PF_H_BOX_H + PF_H_PAD_BOT;
  const cy = PF_H_PAD_TOP + PF_H_BOX_H / 2;
  const parts = [];
  parts.push(`<text x="${width / 2}" y="${PF_H_PAD_TOP - 16}" text-anchor="middle" font-size="15" font-weight="700" fill="${BLUE}">${xml(heading)}</text>`);
  let x = PF_H_PAD_X;
  boxes.forEach((b, i) => {
    const textY = cy - ((b.lines.length - 1) * PF_H_LINE_H) / 2 + 5;
    if (b.kind === 'decision') {
      const dx = b.boxW / 2, dy = PF_H_BOX_H / 2;
      const ccx = x + dx;
      parts.push(`<polygon points="${ccx},${cy - dy} ${ccx + dx},${cy} ${ccx},${cy + dy} ${ccx - dx},${cy}" fill="${YELLOW}" stroke="${BLUE}" stroke-width="1.6"/>`);
      b.lines.forEach((line, li) => {
        parts.push(`<text x="${ccx}" y="${textY + li * PF_H_LINE_H}" text-anchor="middle" font-size="12" fill="#222">${xml(line)}</text>`);
      });
    } else if (b.kind === 'terminal') {
      parts.push(`<rect x="${x}" y="${PF_H_PAD_TOP}" width="${b.boxW}" height="${PF_H_BOX_H}" rx="${PF_H_BOX_H / 2}" fill="${GRAY_FILL}" stroke="${BLUE}" stroke-width="1.6"/>`);
      b.lines.forEach((line, li) => {
        parts.push(`<text x="${x + b.boxW / 2}" y="${textY + li * PF_H_LINE_H}" text-anchor="middle" font-size="12" font-weight="700" fill="${BLUE}">${xml(line)}</text>`);
      });
    } else {
      parts.push(`<rect x="${x}" y="${PF_H_PAD_TOP}" width="${b.boxW}" height="${PF_H_BOX_H}" fill="#FFFFFF" stroke="${BLUE}" stroke-width="1.6"/>`);
      b.lines.forEach((line, li) => {
        parts.push(`<text x="${x + b.boxW / 2}" y="${textY + li * PF_H_LINE_H}" text-anchor="middle" font-size="12" fill="#222">${xml(line)}</text>`);
      });
    }
    x += b.boxW;
    if (i < boxes.length - 1) {
      const ax1 = x + 2, ax2 = x + PF_H_ARROW_W - 8;
      parts.push(`<line x1="${ax1}" y1="${cy}" x2="${ax2}" y2="${cy}" stroke="${BLUE}" stroke-width="1.6"/>`);
      parts.push(`<polygon points="${ax2},${cy - 6} ${ax2},${cy + 6} ${x + PF_H_ARROW_W},${cy}" fill="${BLUE}"/>`);
      x += PF_H_ARROW_W;
    }
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(width * RENDER_SCALE)}" height="${Math.round(totalH * RENDER_SCALE)}" viewBox="0 0 ${width} ${totalH}" font-family="Arial,sans-serif" font-size="12">
<rect width="${width}" height="${totalH}" fill="#FFF"/>
${parts.join('\n')}
</svg>`;
}

export function processFlowHorizontalMetrics(items = []) {
  const { totalW } = pfHorizontalLayout(items);
  const totalH = PF_H_PAD_TOP + PF_H_BOX_H + PF_H_PAD_BOT;
  return { width: Math.round(totalW * RENDER_SCALE), height: Math.round(totalH * RENDER_SCALE) };
}

// ──────────────────────────────────────────────────────────────
// Branching flowchart renderer (v12) — Mermaid-style decision flow
//
// Why: the linear horizontal renderer can only show a single chain of boxes.
// Real ABAP report logic branches (validation fail → re-enter, empty result →
// exit) and loops back. To make the xlsx "처리 흐름도" read like the Markdown
// spec's `flowchart TD`, this renderer consumes a small graph:
//   {
//     nodes: [{ id, type:'start'|'end'|'process'|'decision'|'io', label,
//               lane?: 'right' }],          // lane:'right' = exception side-path
//     edges: [{ from, to, label?, route? }] // route auto-derived from geometry
//   }
// Layout: spine nodes (lane != 'right', in array order) stack down the centre
// column; side nodes align to the y of the decision that branches into them.
// Edges enter side targets from the east so loop-backs / exits never collide
// with the vertical spine arrows. `\n` in a label forces a line break.
// Design: rounded process boxes, amber decision diamonds, red message
// parallelograms, blue start/end pills, drop-shadows, marker arrowheads,
// colour-coded 예/아니오 edge chips, and a localized shape legend.
// ──────────────────────────────────────────────────────────────

const FC_CENTER_X = 250;
const FC_RIGHT_X  = 620;
const FC_WIDTH    = 800;
const FC_PROC_W   = 300;
const FC_DEC_W    = 240;
const FC_LINE_H   = 17;
const FC_VGAP     = 48;
const FC_PAD_TOP  = 66;
const FC_PAD_BOT  = 56;
const FC_SKIP_X   = 62;   // left lane for spine edges that skip nodes; the widest box starts at 100
const FC_LANE_GAP = 12;   // spacing between parallel lane edges
const FC_SIB_GAP  = 20;   // vertical offset between left-lane edges that leave the same node
const FC_SIDE_GAP = 14;   // minimum vertical gap between stacked side (message) nodes
const FC_INK      = '#2B3A4A';
const FC_EDGE     = '#5E7388';

function fcWrap(label, maxPx) {
  return String(label ?? '').split('\n').flatMap(seg => wrapTextPx(seg, maxPx));
}

function fcMeasure(n) {
  const type = n.type || 'process';
  if (type === 'decision') {
    const lines = fcWrap(n.label, FC_DEC_W - 86);
    // Diamond taper: lines off-centre sit where the polygon is narrower.
    // Size the half-height so the widest outer line still fits INSIDE the
    // diamond edge (avail half-width at offset o = (w/2)·(1 − o/dy)).
    const maxW = Math.max(...lines.map(l => approxTextWidthPx(l)));
    const maxOff = ((lines.length - 1) / 2) * FC_LINE_H + 12;
    const dy = maxOff / Math.max(0.3, 1 - maxW / FC_DEC_W);
    return { type, w: FC_DEC_W, h: Math.max(92, Math.round(dy * 2), lines.length * FC_LINE_H + 34), lines };
  }
  if (type === 'start' || type === 'end') {
    const lines = fcWrap(n.label, 240);
    const tw = Math.max(...lines.map(l => approxTextWidthPx(l)));
    return { type, w: Math.max(120, tw + 56), h: Math.max(42, lines.length * FC_LINE_H + 18), lines };
  }
  const W = FC_PROC_W;
  const lines = fcWrap(n.label, W - 30);
  return { type, w: W, h: Math.max(46, lines.length * FC_LINE_H + 20), lines };
}

function layoutFlowchart(graph = {}) {
  const nodes = graph.nodes || [];
  const edges = graph.edges || [];
  const byId = Object.fromEntries(nodes.map(n => [n.id, n]));
  const pos = {};
  // Side nodes hang off the spine node that points at them, centred on it.
  const sidesOf = {};
  for (const n of nodes) {
    if (n.lane !== 'right') continue;
    const src = edges.find(e => e.to === n.id && byId[e.from] && byId[e.from].lane !== 'right');
    if (src) (sidesOf[src.from] ||= []).push(n);
  }
  // Stack spine nodes (centre column); `spine` is the stacking order. A tall
  // side node (a long message list) would overlap the side node above it or
  // run off the top, so its spine node moves down until the side node clears.
  let y = FC_PAD_TOP;
  let order = 0;
  let sideBottom = FC_PAD_TOP - FC_SIDE_GAP;
  for (const n of nodes) {
    if (n.lane === 'right') continue;
    const m = fcMeasure(n);
    const sides = (sidesOf[n.id] || []).map(s => ({ id: s.id, m: fcMeasure(s) }));
    const sideH = sides.reduce((h, s) => h + s.m.h, 0) + FC_SIDE_GAP * Math.max(0, sides.length - 1);
    if (sides.length) y = Math.max(y, sideBottom + FC_SIDE_GAP + sideH / 2 - m.h / 2);
    const cy = y + m.h / 2;
    pos[n.id] = { ...m, x: FC_CENTER_X, yTop: y, cy, spine: order++ };
    let top = cy - sideH / 2;
    for (const s of sides) {
      pos[s.id] = { ...s.m, x: FC_RIGHT_X, yTop: top, cy: top + s.m.h / 2 };
      top += s.m.h + FC_SIDE_GAP;
    }
    if (sides.length) sideBottom = cy + sideH / 2;
    y += m.h + FC_VGAP;
  }
  let maxY = Math.max(y - FC_VGAP, sideBottom);
  // A side node no spine node points at goes to the top of the side column.
  for (const n of nodes) {
    if (n.lane !== 'right' || pos[n.id]) continue;
    const m = fcMeasure(n);
    pos[n.id] = { ...m, x: FC_RIGHT_X, yTop: FC_PAD_TOP, cy: FC_PAD_TOP + m.h / 2 };
    maxY = Math.max(maxY, FC_PAD_TOP + m.h);
  }
  // Lanes for edges that cannot run straight. A spine edge that skips nodes
  // (a "no → end" shortcut) or climbs back up gets its own left lane; a side
  // node's exit gets an outer right lane when another side node sits in its
  // way. Each such edge has its own offset so parallel ones stay apart.
  // Several left-lane edges from one node (a three-way decision) each get a
  // sibling number: the first leaves at the node's centre line, the others
  // on their own row below (or above) it, so every edge keeps a visible label.
  const lanes = new Map();
  const leftFrom = new Map();
  let left = 0;
  let right = 0;
  edges.forEach((e, i) => {
    const a = pos[e.from], b = pos[e.to];
    if (!a || !b) return;
    const aSide = byId[e.from]?.lane === 'right', bSide = byId[e.to]?.lane === 'right';
    if (!aSide && !bSide && b.spine !== a.spine + 1) {
      const sib = leftFrom.get(e.from) || 0;
      leftFrom.set(e.from, sib + 1);
      lanes.set(i, { side: 'left', k: left++, sib });
    }
    if (aSide && !bSide) {
      const lo = Math.min(a.cy, b.cy), hi = Math.max(a.cy, b.cy);
      const blocked = nodes.some(n => n.id !== e.from && n.lane === 'right' && pos[n.id]
        && pos[n.id].yTop < hi && pos[n.id].yTop + pos[n.id].h > lo);
      if (blocked) lanes.set(i, { side: 'right', k: right++ });
    }
  });
  edges.forEach((e, i) => {
    const lane = lanes.get(i);
    if (lane?.side === 'left') lane.sibN = leftFrom.get(e.from);
  });
  return { nodes, edges, byId, pos, lanes, width: FC_WIDTH, height: maxY + FC_PAD_BOT };
}

function fcNodeSvg(p, n) {
  const cx = p.x, cy = p.cy, w = p.w, h = p.h, top = p.yTop;
  const startY = cy - ((p.lines.length - 1) * FC_LINE_H) / 2 + 4;
  const texts = (fill, weight) => p.lines.map((ln, i) =>
    `<text x="${cx}" y="${startY + i * FC_LINE_H}" text-anchor="middle" font-size="12.5"${weight ? ' font-weight="700"' : ''} fill="${fill}">${xml(ln)}</text>`).join('');
  if (p.type === 'decision') {
    const dx = w / 2, dy = h / 2;
    return `<polygon points="${cx},${top} ${cx + dx},${cy} ${cx},${top + h} ${cx - dx},${cy}" fill="#FFF6D8" stroke="#D9A400" stroke-width="1.6" filter="url(#fcsh)"/>${texts(FC_INK)}`;
  }
  if (p.type === 'start' || p.type === 'end') {
    return `<rect x="${cx - w / 2}" y="${top}" width="${w}" height="${h}" rx="${h / 2}" ry="${h / 2}" fill="#2E6FB0" stroke="#24598F" stroke-width="1.4" filter="url(#fcsh)"/>${texts('#FFFFFF', true)}`;
  }
  if (p.type === 'io') {
    const sk = 14, L = cx - w / 2, R = cx + w / 2;
    return `<polygon points="${L + sk},${top} ${R},${top} ${R - sk},${top + h} ${L},${top + h}" fill="#FCE7E4" stroke="#C0563E" stroke-width="1.5" filter="url(#fcsh)"/>${texts(FC_INK)}`;
  }
  return `<rect x="${cx - w / 2}" y="${top}" width="${w}" height="${h}" rx="7" ry="7" fill="#F4F8FC" stroke="#5A85AE" stroke-width="1.5" filter="url(#fcsh)"/>${texts(FC_INK)}`;
}

function fcChip(x, y, text, color) {
  const w = approxTextWidthPx(text) + 12;
  return `<rect x="${x - w / 2}" y="${y - 11}" width="${w}" height="16" rx="3" fill="#FFFFFF" stroke="#D7DEE6"/>`
    + `<text x="${x}" y="${y + 1}" text-anchor="middle" font-size="11" font-weight="700" fill="${color}">${xml(text)}</text>`;
}

function fcEdgeRoute(e, L, lang, i) {
  const a = L.pos[e.from], b = L.pos[e.to];
  if (!a || !b) return null;
  const aSide = L.byId[e.from]?.lane === 'right';
  const bSide = L.byId[e.to]?.lane === 'right';
  const south = p => ({ x: p.x, y: p.yTop + p.h });
  const north = p => ({ x: p.x, y: p.yTop });
  const east  = p => ({ x: p.x + p.w / 2, y: p.cy });
  const west  = p => ({ x: p.x - p.w / 2, y: p.cy });
  const lane = L.lanes?.get(i);
  let pts, label = e.label, lx, ly, lcol = '#56657A';
  const yesNo = () => {
    if (label === legendFor(lang).fc_no || /no|아니|いいえ/i.test(label || '')) lcol = '#B0402F';
    else if (label === legendFor(lang).fc_yes || /yes|예|はい/i.test(label || '')) lcol = '#1E7A46';
  };
  if (lane?.side === 'left') {                 // spine shortcut / climb-back: left lane
    const x = FC_SKIP_X - lane.k * FC_LANE_GAP;
    const w0 = west(a);
    if (!lane.sib) {
      pts = [w0, { x, y: a.cy }, { x, y: b.cy }, west(b)];
      lx = (x + w0.x) / 2; ly = a.cy - 7;
    } else {
      // Drop to its own row first; the sibling with the largest offset jogs
      // closest to the node so the jogs never cross each other's rows.
      const row = a.cy + (b.cy >= a.cy ? 1 : -1) * lane.sib * FC_SIB_GAP;
      const jx = w0.x - 6 - 8 * (lane.sibN - 1 - lane.sib);
      pts = [w0, { x: jx, y: a.cy }, { x: jx, y: row }, { x, y: row }, { x, y: b.cy }, west(b)];
      lx = (x + jx) / 2; ly = row - 7;
    }
    yesNo();
  } else if (lane?.side === 'right') {         // side exit around another side node
    const x = FC_WIDTH - 12 - lane.k * FC_LANE_GAP;
    pts = [east(a), { x, y: a.cy }, { x, y: b.cy }, east(b)];
    // The lane hugs the right edge; keep its chip inside the canvas.
    lx = Math.min(x, FC_WIDTH - (approxTextWidthPx(label || '') + 12) / 2 - 4);
    ly = (a.cy + b.cy) / 2; lcol = '#7A4B9C';
  } else if (!aSide && bSide) {                // decision → exception (horizontal)
    // Straight when the side node sits on the source row; an elbow when it
    // was stacked below another side node of the same source.
    const mx = (a.x + a.w / 2 + b.x - b.w / 2) / 2;
    pts = Math.abs(b.cy - a.cy) < 1
      ? [east(a), { x: b.x - b.w / 2, y: a.cy }]
      : [east(a), { x: mx, y: a.cy }, { x: mx, y: b.cy }, { x: b.x - b.w / 2, y: b.cy }];
    lx = (a.x + a.w / 2 + b.x - b.w / 2) / 2; ly = a.cy - 7;
    if (label === legendFor(lang).fc_no || /no|아니|いいえ/i.test(label || '')) lcol = '#B0402F';
  } else if (aSide && !bSide) {                // side → spine (loop-back up / exit down)
    const start = b.cy < a.cy ? north(a) : south(a);
    pts = [start, { x: a.x, y: b.cy }, east(b)];
    lx = a.x; ly = (start.y + b.cy) / 2; lcol = '#7A4B9C';
  } else {                                      // spine vertical
    pts = [south(a), north(b)];
    lx = a.x + 12; ly = south(a).y + 17;
    if (label === legendFor(lang).fc_yes || /yes|예|はい/i.test(label || '')) lcol = '#1E7A46';
  }
  return { from: e.from, to: e.to, pts, label, lx, ly, lcol };
}

/**
 * Arrows that meet at one point of a node (an arrow in and an arrow out on the same side, or two arrows in; arrows that only leave are left alone)
 * would run on top of each other. Each one keeps its own row (or column) up to a short diagonal into the
 * shared point, so the meeting point reads as a chevron and every arrow can be followed. `routes`:
 * [{ pts: [{x, y}, …] }] — first and last point sit on a node. Changes the routes in place.
 */
export function fanSharedPorts(routes, { gap = 11, stub = 16 } = {}) {
  const at = new Map();
  routes.forEach((r, ri) => {
    if (!r || r.pts.length < 2) return;
    for (const end of ['start', 'end']) {
      const p = end === 'start' ? r.pts[0] : r.pts.at(-1);
      const key = `${Math.round(p.x)},${Math.round(p.y)}`;
      if (!at.has(key)) at.set(key, []);
      at.get(key).push({ ri, end });
    }
  });
  for (const list of at.values()) {
    if (list.length < 2) continue;
    const info = list.map(({ ri, end }) => {
      const pts = routes[ri].pts, n = pts.length;
      const port = end === 'start' ? pts[0] : pts[n - 1];
      const next = end === 'start' ? pts[1] : pts[n - 2];
      const far = (end === 'start' ? pts[2] : pts[n - 3]) || next;
      return { ri, end, port, next, far, horiz: Math.abs(next.y - port.y) < 0.5 };
    });
    // only arrows that leave the point the same way can overlap
    for (const horiz of [true, false]) {
      const grp = info.filter(x => x.horiz === horiz);
      // arrows that only leave the point are a fork (a decision's branches): they may share it
      if (grp.length < 2 || grp.filter(x => x.end === 'end').length === 0) continue;
      grp.sort((p, q) => (horiz ? p.far.y - q.far.y : p.far.x - q.far.x));
      grp.forEach((g, k) => {
        const o = (k - (grp.length - 1) / 2) * gap;
        if (!o) return;
        const pts = routes[g.ri].pts, n = pts.length;
        const dir = horiz ? Math.sign(g.next.x - g.port.x) || -1 : Math.sign(g.next.y - g.port.y) || 1;
        const q = horiz ? { x: g.port.x + dir * stub, y: g.port.y + o } : { x: g.port.x + o, y: g.port.y + dir * stub };
        // a bend point moves onto the arrow's own row; a straight two-point arrow only gets the diagonal stub
        if (n > 2) { const ni = g.end === 'start' ? 1 : n - 2; if (horiz) pts[ni].y = g.port.y + o; else pts[ni].x = g.port.x + o; }
        pts.splice(g.end === 'start' ? 1 : n - 1, 0, q);
      });
    }
  }
  return routes;
}

function fcEdgeSvg(r) {
  if (!r) return '';
  const poly = `<polyline points="${r.pts.map(p => `${p.x},${p.y}`).join(' ')}" fill="none" stroke="${FC_EDGE}" stroke-width="1.7" marker-end="url(#fcarrow)"/>`;
  return poly + (r.label ? fcChip(r.lx, r.ly, r.label, r.lcol) : '');
}

function fcLegendSvg(lang, y, width) {
  const L = legendFor(lang);
  const items = [
    ['terminal', L.fc_terminal], ['process', L.fc_process],
    ['decision', L.fc_decision], ['message', L.fc_message],
  ];
  const swatch = (kind, x) => {
    if (kind === 'terminal') return `<rect x="${x}" y="${y - 9}" width="22" height="13" rx="6.5" fill="#2E6FB0" stroke="#24598F"/>`;
    if (kind === 'decision') return `<polygon points="${x + 11},${y - 10} ${x + 22},${y - 2} ${x + 11},${y + 6} ${x},${y - 2}" fill="#FFF6D8" stroke="#D9A400"/>`;
    if (kind === 'message')  return `<polygon points="${x + 4},${y - 9} ${x + 22},${y - 9} ${x + 18},${y + 4} ${x},${y + 4}" fill="#FCE7E4" stroke="#C0563E"/>`;
    return `<rect x="${x}" y="${y - 9}" width="22" height="13" rx="3" fill="#F4F8FC" stroke="#5A85AE"/>`;
  };
  // Lay the four legend entries out centred under the chart.
  const cellW = 165;
  const startX = Math.max(20, (width - cellW * items.length) / 2);
  return items.map((it, i) => {
    const x = startX + i * cellW;
    return swatch(it[0], x) + `<text x="${x + 30}" y="${y + 1}" font-size="11.5" fill="#56657A">${xml(it[1])}</text>`;
  }).join('');
}

/** drawFreeFlow options for a page or image in `lang`: heading, legend, yes / no labels. */
export function freeFlowOptions(lang = 'ko', heading = null) {
  const T = legendFor(lang);
  return {
    heading: heading || T.flow_heading, yes: T.fc_yes, no: T.fc_no,
    legend: { terminal: T.fc_terminal, process: T.fc_process, decision: T.fc_decision, message: T.fc_message },
  };
}

/**
 * Auto-layout result as a free graph (flow-draw.mjs): every node gets the
 * position the layout gave it, every edge the sides it was drawn between,
 * so the page editor starts from the picture the reader already saw.
 */
export function flowchartToFree(graph = {}) {
  const L = layoutFlowchart(graph);
  const side = (id) => L.byId[id]?.lane === 'right';
  const nodes = L.nodes.filter(n => L.pos[n.id]).map(n => ({
    id: String(n.id), type: n.type || 'process', label: String(n.label ?? ''), x: L.pos[n.id].x, y: Math.round(L.pos[n.id].cy),
  }));
  const edges = L.edges.filter(e => L.pos[e.from] && L.pos[e.to]).map((e) => {
    // Sides only where the layout routed round other nodes; plain edges pick
    // their sides from where the nodes sit, so they follow a node the user moves.
    const i = L.edges.indexOf(e), lane = L.lanes.get(i), a = L.pos[e.from], b = L.pos[e.to];
    let s = null;
    if (lane?.side === 'left') s = ['W', 'W'];
    else if (lane?.side === 'right') s = ['E', 'E'];
    else if (side(e.from) && !side(e.to)) s = [b.cy < a.cy ? 'N' : 'S', 'E'];
    return { from: String(e.from), to: String(e.to), ...(e.label ? { label: String(e.label) } : {}), ...(s ? { fromSide: s[0], toSide: s[1] } : {}) };
  });
  return { layout: 'free', nodes, edges };
}

/** Linear flow (string[], `?` decision, `!` end) as a free graph laid out in one row. */
export function linearFlowToFree(items = []) {
  const nodes = [];
  let x = 0;
  items.forEach((raw, i) => {
    const txt = String(raw ?? '').trim();
    const type = /^\?/.test(txt) ? 'decision' : /^!/.test(txt) ? 'end' : 'process';
    const node = { id: `n${i + 1}`, type, label: txt.replace(/^[?!]\s*/, ''), x: 0, y: 0 };
    const w = measureFlowNode(node).w;
    node.x = Math.round(x + w / 2);
    x += w + 46;
    nodes.push(node);
  });
  const edges = nodes.slice(1).map((n, i) => ({ from: nodes[i].id, to: n.id }));
  return { layout: 'free', nodes, edges };
}

/** Any processFlow shape (string[], auto graph, free graph) as a free graph; null when empty. */
export function toFreeFlow(flow) {
  if (isFreeGraph(flow)) return flow;
  if (flow && !Array.isArray(flow) && Array.isArray(flow.nodes)) return flow.nodes.length ? flowchartToFree(flow) : null;
  if (Array.isArray(flow) && flow.length) return linearFlowToFree(flow);
  return null;
}

/** Program frames for a laid-out flow. Every node belongs to the program / TCode / RFC it runs in: its `group`,
 *  else the first one named in its `where` (not for io nodes — their `where` names a table or message), else the
 *  program of the node before it (a decision, a save or the end runs where the step before it ran), else of the
 *  node after it. Nodes of one program share a frame; a node of another program in between splits it. Each
 *  program gets its own tint and a tab on the frame's top-left corner ("TCode · ZXX01"). Returns { svg, tabs, extraW }. */
const FC_GROUP_RE = /\b(Z[A-Z0-9_]{2,}|SAPM[A-Z0-9]+|BAPI_[A-Z0-9_]+|[A-Z]{2,4}\d{1,3}[A-Z]?N?)\b/;
const FC_GROUP_TINTS = [
  { fill: '#EAF3FB', stroke: '#3B6E99' }, { fill: '#EDF6EE', stroke: '#4A7D52' },
  { fill: '#F4EFFA', stroke: '#76589A' }, { fill: '#FCF4E7', stroke: '#9C6B25' },
];
function fcGroupKind(where, key) {
  if (/RFC|BAPI_|^Z_/i.test(`${where} ${key}`)) return 'RFC';
  if (/배치|batch|job|ジョブ|SM36/i.test(where)) return 'Job';
  if (/프로그램|program|プログラム|SE38|SA38/i.test(where)) return 'Program';
  return 'TCode';
}
export function flowGroupFrames(L) {
  const nodes = (L.nodes || []).filter(n => L.pos[n.id]);
  const own = (n) => n.group || (n.type === 'io' ? '' : (FC_GROUP_RE.exec(n.where || '') || [])[1]) || '';
  const key = new Map(nodes.map(n => [n.id, own(n)]));
  const where = new Map(nodes.filter(n => own(n)).map(n => [own(n), n.where || '']));
  // inherit along the edges, the nodes before first, then the nodes after; repeat until nothing changes
  // (a dead end after a decision that only learnt its program from the node after it)
  for (let round = 0, any = true; any && round <= nodes.length; round++) {
    any = false;
    for (const dir of ['from', 'to']) {
      for (let pass = 0, changed = true; changed && pass < nodes.length; pass++) {
        changed = false;
        for (const e of L.edges || []) {
          const [src, dst] = dir === 'from' ? [e.from, e.to] : [e.to, e.from];
          if (key.has(dst) && !key.get(dst) && key.get(src)) { key.set(dst, key.get(src)); changed = any = true; }
        }
        if (changed && dir === 'to') break; // back to the nodes-before pass first
      }
    }
  }
  const items = nodes.filter(n => key.get(n.id)).map(n => ({ n, k: key.get(n.id), p: L.pos[n.id] }));
  if (!items.length) return { svg: '', tabs: '', extraW: 0 };
  const box = (p) => ({ x0: p.x - p.w / 2, x1: p.x + p.w / 2, y0: p.yTop, y1: p.yTop + p.h });
  const frames = [];
  for (const k of [...new Set(items.map(i => i.k))]) {
    const mine = items.filter(i => i.k === k).sort((a, b) => a.p.yTop - b.p.yTop);
    let cur = null;
    for (const it of mine) {
      const b = box(it.p);
      if (cur) {
        const u = { x0: Math.min(cur.x0, b.x0), x1: Math.max(cur.x1, b.x1), y0: cur.y0, y1: Math.max(cur.y1, b.y1) };
        const blocked = nodes.some(o => { if (key.get(o.id) === k) return false; const ob = box(L.pos[o.id]); return ob.x1 > u.x0 && ob.x0 < u.x1 && ob.y1 > u.y0 && ob.y0 < u.y1; });
        if (!blocked) { Object.assign(cur, u); continue; }
        frames.push(cur);
      }
      cur = { k, ...b };
    }
    if (cur) frames.push(cur);
  }
  // frames in the centre column share one width, so the column reads as one band of program blocks
  const spine = items.filter(i => i.n.lane !== 'right').map(i => box(i.p));
  const sx0 = Math.min(...spine.map(b => b.x0)), sx1 = Math.max(...spine.map(b => b.x1));
  for (const f of frames) { f.x0 = Math.min(f.x0, sx0); f.x1 = Math.max(f.x1, sx1); }
  const keys = [...new Set(frames.map(f => f.k))];
  const PADX = 24, PADTOP = 20, PADBOT = 11;
  const body = [], tabs = [];
  for (const f of frames) {
    const t = FC_GROUP_TINTS[keys.indexOf(f.k) % FC_GROUP_TINTS.length];
    const kind = fcGroupKind(where.get(f.k) || '', f.k);
    const x = f.x0 - PADX, y = f.y0 - PADTOP, w = f.x1 - f.x0 + PADX * 2, h = f.y1 - f.y0 + PADTOP + PADBOT;
    const kw = approxTextWidthPx(kind) * 0.95 + 12, nw = approxTextWidthPx(f.k) * 1.32 + 16;
    body.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" fill="${t.fill}" fill-opacity="0.7" stroke="${t.stroke}" stroke-width="1.3"/>`);
    tabs.push(`<rect x="${x + 10}" y="${y - 10}" width="${kw + nw}" height="20" rx="4" fill="${t.stroke}"/>`
      + `<rect x="${x + 11}" y="${y - 9}" width="${kw - 1}" height="18" rx="3" fill="#FFFFFF" fill-opacity="0.9"/>`
      + `<text x="${x + 10 + kw / 2}" y="${y + 4}" text-anchor="middle" font-size="10" font-weight="700" fill="${t.stroke}">${xml(kind)}</text>`
      + `<text x="${x + 10 + kw + nw / 2}" y="${y + 4.5}" text-anchor="middle" font-size="12.5" font-weight="700" fill="#FFFFFF">${xml(f.k)}</text>`);
  }
  const right = Math.max(...frames.map(f => f.x1 + PADX + 6));
  // the tabs are drawn over the arrows: an arrow into the first node of a frame runs under its tab
  return { svg: body.join('\n'), tabs: tabs.join('\n'), extraW: Math.max(0, right - L.width) };
}

export function renderFlowchartSVG(graph = {}, { lang = 'ko', heading = null, groups = false } = {}) {
  if (isFreeGraph(graph)) {
    return `<?xml version="1.0" encoding="UTF-8"?>\n${drawFreeFlow(graph, { ...freeFlowOptions(lang, heading), scale: RENDER_SCALE }).svg}`;
  }
  heading = heading || legendFor(lang).flow_heading;
  const L = layoutFlowchart(graph);
  const defs = `<defs>`
    + `<marker id="fcarrow" markerWidth="11" markerHeight="11" refX="8.5" refY="3.2" orient="auto" markerUnits="userSpaceOnUse"><path d="M0,0 L9.5,3.2 L0,6.4 Z" fill="${FC_EDGE}"/></marker>`
    + `<filter id="fcsh" x="-12%" y="-25%" width="124%" height="150%"><feDropShadow dx="0" dy="1.4" stdDeviation="1.5" flood-color="#8C9BAA" flood-opacity="0.45"/></filter>`
    + `</defs>`;
  const edgeSvg = fanSharedPorts((L.edges || []).map((e, i) => fcEdgeRoute(e, L, lang, i))).map(fcEdgeSvg).join('\n');
  const nodeSvg = (L.nodes || []).map(n => fcNodeSvg(L.pos[n.id], n)).join('\n');
  const legendSvg = fcLegendSvg(lang, L.height - 22, L.width);
  const G = groups ? flowGroupFrames(L) : { svg: '', tabs: '', extraW: 0 };
  const W = L.width + G.extraW;
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(W * RENDER_SCALE)}" height="${Math.round(L.height * RENDER_SCALE)}" viewBox="0 0 ${W} ${L.height}" font-family="Arial,sans-serif" font-size="12">
${defs}
<rect width="${W}" height="${L.height}" fill="#FFF"/>
<text x="${L.width / 2}" y="34" text-anchor="middle" font-size="16" font-weight="700" fill="#0A4F8C">${xml(heading)}</text>
${G.svg}
${edgeSvg}
${G.tabs}
${nodeSvg}
${legendSvg}
</svg>`;
}

export function flowchartMetrics(graph = {}) {
  if (isFreeGraph(graph)) {
    const { width, height } = drawFreeFlow(graph, { ...freeFlowOptions(), scale: RENDER_SCALE });
    return { width, height };
  }
  const L = layoutFlowchart(graph);
  return { width: Math.round(L.width * RENDER_SCALE), height: Math.round(L.height * RENDER_SCALE) };
}

// ──────────────────────────────────────────────────────────────
// Sequence diagram renderer (v13) — high-quality PNG replacement for the
// Mermaid `sequenceDiagram` blocks (formerly package-to-process). Lifelines,
// sync (solid/filled) + return (dashed/open) arrows, self-messages, notes,
// and alt/opt/loop frames with label tabs + else dividers. Coloured actor
// (human) vs participant (system/object) headers, drop-shadows, marker arrows.
//
// spec: {
//   actors: [{ id, label, kind:'actor'|'participant' }],   // left→right order
//   items: [
//     { m:[from,to], t:'text' },           // sync call  (solid, filled arrow)
//     { m:[from,to], t:'text', r:true },   // return     (dashed, open arrow)
//     { note:'text', over:[id,...] },      // note box over one/more lifelines
//     { alt:'label' } | { opt:'label' } | { loop:'label' },  // open a frame
//     { elselbl:'label' },                 // else divider inside an alt frame
//     { end:true },                        // close the most-recent frame
//   ]
// }
// ──────────────────────────────────────────────────────────────
// SQ_COL_W compressed 198→156 so wide multi-actor diagrams (up to ~14
// lifelines) render at a smaller absolute px width — markdown viewers
// downscale to body width, so a narrower source image = larger apparent
// text. Paired with the +1 font bumps below (header 12→13, label 11.5→12.5)
// the font/column ratio rises ~40%, the lever that actually drives on-screen
// legibility (apparent_font ≈ font_px · containerWidth / imageWidth).
const SQ_COL_W = 156, SQ_LEFT = 30, SQ_TOP = 56, SQ_HEAD_H = 50;
const SQ_HEAD_GAP = 22, SQ_ROW = 48, SQ_NOTE = 42, SQ_BOT = 30;
// SQ_FRAG_CLOSE 14→22: a label right after a frame close stacks upward from
// its arrow (rect top ≈ close+14−18) — at 14 the white label box always
// clipped ~4px of the frame's bottom border.
const SQ_FRAG_OPEN = 32, SQ_FRAG_ELSE = 26, SQ_FRAG_CLOSE = 22, SQ_SELF = 40;
const SQ_HEAD_W = SQ_COL_W - 34;
const SQ_INK = '#2B3A4A', SQ_LIFE = '#A7B3C0', SQ_MLINE = '#3C5063', SQ_RET = '#6B7C8D';
function seqActorX(i) { return SQ_LEFT + SQ_HEAD_W / 2 + i * SQ_COL_W; }

function layoutSequence(spec = {}) {
  const actors = spec.actors || [];
  const idx = Object.fromEntries(actors.map((a, i) => [a.id, i]));
  const placed = [], frames = [], stack = [];
  let y = SQ_TOP + SQ_HEAD_H + SQ_HEAD_GAP;
  for (const it of (spec.items || [])) {
    if (it.alt != null || it.opt != null || it.loop != null) {
      const kind = it.alt != null ? 'alt' : it.opt != null ? 'opt' : 'loop';
      const fr = { kind, label: it.alt ?? it.opt ?? it.loop, y0: y - 8, elses: [],
                   minI: 0, maxI: Math.max(0, actors.length - 1) };
      stack.push(fr); frames.push(fr); y += SQ_FRAG_OPEN;
    } else if (it.elselbl != null) {
      const fr = stack[stack.length - 1]; if (fr) fr.elses.push({ y: y - 4, label: it.elselbl });
      y += SQ_FRAG_ELSE;
    } else if (it.end) {
      const fr = stack.pop(); if (fr) fr.y1 = y; y += SQ_FRAG_CLOSE;
    } else if (it.note != null) {
      const ids = (it.over && it.over.length) ? it.over : [actors[0]?.id];
      const is = ids.map(id => idx[id]).filter(v => v != null);
      const lo = Math.min(...is), hi = Math.max(...is);
      // Same wrap width the renderer uses ((x1-x0)-18) so layout and paint
      // agree; advance y by the REAL box height, not the fixed slot, so a
      // tall note never bleeds into the next row.
      const nLines = wrapTextPx(String(it.note), (hi - lo) * SQ_COL_W + SQ_HEAD_W - 18);
      const h = Math.max(SQ_NOTE - 10, nLines.length * 15 + 12);
      placed.push({ type: 'note', y, lo, hi, text: it.note, h });
      y += h + 10;
    } else if (it.m) {
      const fi = idx[it.m[0]], ti = idx[it.m[1]];
      if (fi == null || ti == null) continue;
      const self = fi === ti;
      // Message labels stack UPWARD from the arrow (seqLabel), so a wrapped
      // 2-3 line label pokes into whatever sits above — the actor headers
      // (painted later → they cover the text), a frame tab, or the previous
      // row. Reserve the extra lines' height BEFORE placing the arrow.
      const nLines = it.t ? wrapTextPx(String(it.t), 138).length : 1;
      y += (nLines - 1) * 15;
      placed.push({ type: 'msg', y, fi, ti, self, text: it.t || '', ret: !!it.r });
      y += self ? SQ_SELF : SQ_ROW;
    }
  }
  for (const fr of stack) fr.y1 = y;
  const width = SQ_LEFT * 2 + Math.max(0, actors.length - 1) * SQ_COL_W + SQ_HEAD_W;
  return { actors, idx, placed, frames, width, height: y + SQ_BOT };
}

function seqLabel(cx, y, text, anchor = 'middle', ret = false) {
  if (!text) return '';
  const lines = wrapTextPx(String(text), 138);
  const lh = 14.5, top = y - (lines.length - 1) * lh;
  const cw = Math.max(...lines.map(l => approxTextWidthPx(l))) + 10;
  const x0 = anchor === 'start' ? cx : cx - cw / 2;
  const out = [`<rect x="${x0}" y="${top - 11}" width="${cw}" height="${lines.length * lh + 1}" rx="2.5" fill="#FFFFFF" fill-opacity="0.92"/>`];
  lines.forEach((ln, li) => out.push(`<text x="${anchor === 'start' ? x0 + 5 : cx}" y="${top + li * lh}" text-anchor="${anchor === 'start' ? 'start' : 'middle'}" font-size="12.5" fill="${ret ? '#5B7088' : SQ_INK}">${xml(ln)}</text>`));
  return out.join('');
}

export function renderSequenceDiagramSVG(spec = {}, { lang = 'ko', title = null } = {}) {
  const L = layoutSequence(spec);
  const { actors, placed, frames, width, height } = L;
  const defs = `<defs>`
    + `<marker id="sqf" markerWidth="12" markerHeight="10" refX="9.5" refY="4" orient="auto" markerUnits="userSpaceOnUse"><path d="M0,0 L10,4 L0,8 Z" fill="${SQ_MLINE}"/></marker>`
    + `<marker id="sqo" markerWidth="13" markerHeight="10" refX="10" refY="4" orient="auto" markerUnits="userSpaceOnUse"><path d="M1,0 L11,4 L1,8" fill="none" stroke="${SQ_RET}" stroke-width="1.4"/></marker>`
    + `<filter id="sqsh" x="-20%" y="-30%" width="140%" height="170%"><feDropShadow dx="0" dy="1.2" stdDeviation="1.3" flood-color="#8C9BAA" flood-opacity="0.4"/></filter>`
    + `</defs>`;
  const parts = [];
  // 1. alt/opt/loop frames (behind everything)
  for (const fr of frames) {
    const x0 = seqActorX(fr.minI) - SQ_COL_W / 2 + 14;
    const x1 = seqActorX(fr.maxI) + SQ_COL_W / 2 - 14;
    const y1 = fr.y1 || fr.y0 + 24;
    parts.push(`<rect x="${x0}" y="${fr.y0}" width="${x1 - x0}" height="${y1 - fr.y0}" rx="5" fill="#F5F8FB" fill-opacity="0.5" stroke="#9DAEC0" stroke-width="1.2"/>`);
    const tab = (fr.kind.toUpperCase() + '  ' + fr.label);
    const tabW = approxTextWidthPx(tab) + 16;
    parts.push(`<path d="M${x0},${fr.y0} h${tabW} l-9,15 h-${tabW - 9} z" fill="#DCE7F1" stroke="#9DAEC0" stroke-width="1"/>`);
    parts.push(`<text x="${x0 + 8}" y="${fr.y0 + 12}" font-size="10.5" font-weight="700" fill="#3C5A75">${xml(fr.kind.toUpperCase())} <tspan font-weight="400">${xml(fr.label)}</tspan></text>`);
    for (const el of fr.elses) {
      parts.push(`<line x1="${x0}" y1="${el.y}" x2="${x1}" y2="${el.y}" stroke="#9DAEC0" stroke-width="1" stroke-dasharray="5,3"/>`);
      parts.push(`<text x="${x0 + 8}" y="${el.y - 4}" font-size="10" font-style="italic" fill="#5B7088">[${xml(el.label)}]</text>`);
    }
  }
  // 2. lifelines
  actors.forEach((a, i) => {
    const x = seqActorX(i);
    parts.push(`<line x1="${x}" y1="${SQ_TOP + SQ_HEAD_H}" x2="${x}" y2="${height - SQ_BOT + 8}" stroke="${SQ_LIFE}" stroke-width="1.2" stroke-dasharray="3,4"/>`);
  });
  // 3. messages + notes
  for (const p of placed) {
    if (p.type === 'note') {
      const x0 = seqActorX(p.lo) - SQ_HEAD_W / 2, x1 = seqActorX(p.hi) + SQ_HEAD_W / 2;
      const lines = wrapTextPx(p.text, (x1 - x0) - 18);
      const h = p.h ?? Math.max(SQ_NOTE - 10, lines.length * 15 + 12);
      parts.push(`<rect x="${x0}" y="${p.y - 4}" width="${x1 - x0}" height="${h}" rx="3" fill="#FFF6D8" stroke="#D9A400" filter="url(#sqsh)"/>`);
      lines.forEach((ln, li) => parts.push(`<text x="${(x0 + x1) / 2}" y="${p.y + 12 + li * 15}" text-anchor="middle" font-size="12.5" fill="${SQ_INK}">${xml(ln)}</text>`));
      continue;
    }
    if (p.self) {
      const x = seqActorX(p.fi);
      parts.push(`<path d="M${x},${p.y} h36 v18 h-32" fill="none" stroke="${SQ_MLINE}" stroke-width="1.5" marker-end="url(#sqf)"/>`);
      parts.push(seqLabel(x + 42, p.y + 1, p.text, 'start'));
    } else {
      const x1 = seqActorX(p.fi), x2 = seqActorX(p.ti), dir = x2 > x1 ? 1 : -1;
      parts.push(`<line x1="${x1}" y1="${p.y}" x2="${x2 - dir}" y2="${p.y}" stroke="${p.ret ? SQ_RET : SQ_MLINE}" stroke-width="1.5"${p.ret ? ' stroke-dasharray="6,3" marker-end="url(#sqo)"' : ' marker-end="url(#sqf)"'}/>`);
      parts.push(seqLabel((x1 + x2) / 2, p.y - 7, p.text, 'middle', p.ret));
    }
  }
  // 4. actor headers (top)
  actors.forEach((a, i) => {
    const x = seqActorX(i), isActor = a.kind === 'actor';
    const fill = isActor ? '#6B4FA0' : '#2E6FB0', stroke = isActor ? '#553F80' : '#24598F';
    parts.push(`<rect x="${x - SQ_HEAD_W / 2}" y="${SQ_TOP}" width="${SQ_HEAD_W}" height="${SQ_HEAD_H}" rx="7" fill="${fill}" stroke="${stroke}" filter="url(#sqsh)"/>`);
    if (isActor) {  // small stick-figure to mark a human actor
      const gx = x - SQ_HEAD_W / 2 + 12, gy = SQ_TOP + 13;
      parts.push(`<circle cx="${gx}" cy="${gy}" r="3.2" fill="none" stroke="#FFFFFF" stroke-width="1.3"/><line x1="${gx}" y1="${gy + 3}" x2="${gx}" y2="${gy + 9}" stroke="#FFFFFF" stroke-width="1.3"/><line x1="${gx - 3}" y1="${gy + 5}" x2="${gx + 3}" y2="${gy + 5}" stroke="#FFFFFF" stroke-width="1.3"/>`);
    }
    const lines = wrapTextPx(a.label, SQ_HEAD_W - 18);
    const sy = SQ_TOP + SQ_HEAD_H / 2 - (lines.length - 1) * 8 + 5;
    lines.forEach((ln, li) => parts.push(`<text x="${x}" y="${sy + li * 15}" text-anchor="middle" font-size="13" font-weight="700" fill="#FFFFFF">${xml(ln)}</text>`));
  });
  const heading = title || spec.title;
  const headingSvg = heading ? `<text x="${width / 2}" y="32" text-anchor="middle" font-size="15" font-weight="700" fill="#0A4F8C">${xml(heading)}</text>` : '';
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(width * RENDER_SCALE)}" height="${Math.round(height * RENDER_SCALE)}" viewBox="0 0 ${width} ${height}" font-family="Arial,sans-serif" font-size="12">
${defs}
<rect width="${width}" height="${height}" fill="#FFF"/>
${headingSvg}
${parts.join('\n')}
</svg>`;
}

export function sequenceDiagramMetrics(spec = {}) {
  const L = layoutSequence(spec);
  return { width: Math.round(L.width * RENDER_SCALE), height: Math.round(L.height * RENDER_SCALE) };
}

// ──────────────────────────────────────────────────────────────
// Process map renderer (v13) — high-quality PNG replacement for the Mermaid
// macro `flowchart LR` (formerly package-to-process). Lays a small process DAG into
// left→right layers (longest-path layering), draws numbered process cards
// with bezier connectors + arrowheads. Each card = one business process.
//
// spec: { nodes:[{ id, label, num? }], edges:[{ from, to, label? }] }
// ──────────────────────────────────────────────────────────────
const PM_NW = 200, PM_PAD_X = 36, PM_PAD_TOP = 58, PM_PAD_BOT = 30;
const PM_ARROW_GAP = 116, PM_ROW_GAP = 28, PM_LINE_H = 16;
// Boustrophedon (snake) wrap: a left→right process chain longer than
// PM_MAX_COLS columns wraps onto a second/third row instead of growing
// unbounded to the right. A very wide single-row image is downscaled hard
// by markdown viewers (→ tiny text); wrapping trades width for height so the
// rendered text stays large. Rows alternate flow direction (row 0 L→R,
// row 1 R→L, …) and connect with a vertical U-turn at the fold. Maps with
// ≤ PM_MAX_COLS columns lay out exactly as before (single row, unchanged).
const PM_MAX_COLS = 4;     // columns per row before wrapping
const PM_BAND_GAP = 64;    // vertical gap between wrapped rows (room for the fold connector)

function pmMeasure(n) {
  const lines = fcWrap(n.label, PM_NW - 56);
  return { lines, h: Math.max(56, lines.length * PM_LINE_H + 26) };
}

function layoutProcessMap(spec = {}) {
  const nodes = spec.nodes || [], edges = spec.edges || [];
  const ids = nodes.map(n => n.id);
  const preds = Object.fromEntries(ids.map(id => [id, []]));
  for (const e of edges) if (preds[e.to]) preds[e.to].push(e.from);
  // longest-path layer assignment (iterate to fixpoint — DAG assumed)
  const layer = Object.fromEntries(ids.map(id => [id, 0]));
  for (let pass = 0; pass < ids.length; pass++) {
    let moved = false;
    for (const id of ids) for (const p of preds[id]) {
      if (layer[id] < layer[p] + 1) { layer[id] = layer[p] + 1; moved = true; }
    }
    if (!moved) break;
  }
  const byLayer = {};
  for (const n of nodes) (byLayer[layer[n.id]] ||= []).push(n);
  const meas = Object.fromEntries(nodes.map(n => [n.id, pmMeasure(n)]));
  const maxLayer = Math.max(...Object.values(layer));
  const totalCols = maxLayer + 1;
  // Per-layer (column) stack height.
  const colH = {};
  for (const [lyr, ns] of Object.entries(byLayer)) {
    colH[lyr] = ns.reduce((s, n) => s + meas[n.id].h, 0) + (ns.length - 1) * PM_ROW_GAP;
  }
  // Wrap the column sequence into balanced rows (snake direction).
  const rows = Math.max(1, Math.ceil(totalCols / PM_MAX_COLS));
  const perRow = Math.ceil(totalCols / rows);
  const layerRow = {}, layerVisCol = {};
  for (let l = 0; l < totalCols; l++) {
    const r = Math.floor(l / perRow), p = l % perRow;
    const colsInRow = Math.min(perRow, totalCols - r * perRow);
    layerRow[l] = r;
    layerVisCol[l] = (r % 2 === 0) ? p : (colsInRow - 1 - p);   // odd rows flow right→left
  }
  // Row band heights + tops.
  const rowH = [], rowTop = [];
  for (let r = 0; r < rows; r++) {
    let h = 60;
    for (let l = r * perRow; l < Math.min(totalCols, (r + 1) * perRow); l++) h = Math.max(h, colH[l] || 60);
    rowH[r] = h;
  }
  let yBand = PM_PAD_TOP;
  for (let r = 0; r < rows; r++) { rowTop[r] = yBand; yBand += rowH[r] + PM_BAND_GAP; }
  // Place nodes — each column vertically centred within its row band.
  const pos = {};
  for (const [lyr, ns] of Object.entries(byLayer)) {
    const l = +lyr, r = layerRow[l];
    const x = PM_PAD_X + layerVisCol[l] * (PM_NW + PM_ARROW_GAP);
    let y = rowTop[r] + (rowH[r] - colH[l]) / 2;
    for (const n of ns) {
      const m = meas[n.id];
      pos[n.id] = { x, y, w: PM_NW, h: m.h, cy: y + m.h / 2, lines: m.lines, num: n.num, layer: l, row: r };
      y += m.h + PM_ROW_GAP;
    }
  }
  const width = PM_PAD_X * 2 + perRow * PM_NW + (perRow - 1) * PM_ARROW_GAP;
  const height = rowTop[rows - 1] + rowH[rows - 1] + PM_PAD_BOT;
  return { nodes, edges, pos, width, height };
}

export function renderProcessMapSVG(spec = {}, { lang = 'ko', title = null } = {}) {
  const L = layoutProcessMap(spec);
  const { nodes, edges, pos, width, height } = L;
  const defs = `<defs>`
    + `<marker id="pmar" markerWidth="11" markerHeight="11" refX="8.5" refY="3.2" orient="auto" markerUnits="userSpaceOnUse"><path d="M0,0 L9.5,3.2 L0,6.4 Z" fill="#5E7388"/></marker>`
    + `<filter id="pmsh" x="-15%" y="-25%" width="130%" height="150%"><feDropShadow dx="0" dy="1.4" stdDeviation="1.5" flood-color="#8C9BAA" flood-opacity="0.45"/></filter>`
    + `</defs>`;
  const parts = [];
  // edges (behind) — bezier from source right to target left (or vertical within a column)
  for (const e of edges) {
    const a = pos[e.from], b = pos[e.to]; if (!a || !b) continue;
    let d;
    if (b.row === a.row + 1 && b.layer === a.layer + 1) {
      // snake fold — consecutive columns that wrapped onto the next row share
      // the turn column; drop a vertical U-turn from a's bottom into b's top.
      const cxA = a.x + a.w / 2, cxB = b.x + b.w / 2, h = PM_BAND_GAP * 0.55;
      d = `M${cxA},${a.y + a.h} C${cxA},${a.y + a.h + h} ${cxB},${b.y - h} ${cxB},${b.y - 2}`;
    } else if (b.x > a.x) {
      const x1 = a.x + a.w, x2 = b.x, mx = (x1 + x2) / 2;
      d = `M${x1},${a.cy} C${mx},${a.cy} ${mx},${b.cy} ${x2 - 2},${b.cy}`;
    } else if (a.x === b.x) {              // same column → side loop
      const x = a.x + a.w, off = 26;
      d = `M${x},${a.cy} C${x + off},${a.cy} ${x + off},${b.cy} ${x},${b.cy}`;
    } else {
      const x1 = a.x, x2 = b.x + b.w, mx = (x1 + x2) / 2;
      d = `M${x1},${a.cy} C${mx},${a.cy} ${mx},${b.cy} ${x2 + 2},${b.cy}`;
    }
    parts.push(`<path d="${d}" fill="none" stroke="#5E7388" stroke-width="1.7" marker-end="url(#pmar)"/>`);
  }
  // nodes
  for (const n of nodes) {
    const p = pos[n.id];
    parts.push(`<rect x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" rx="9" fill="#EAF1F8" stroke="#3E7DB3" stroke-width="1.5" filter="url(#pmsh)"/>`);
    if (p.num != null) {
      const bx = p.x + 20, by = p.y + p.h / 2;
      parts.push(`<circle cx="${bx}" cy="${by}" r="13" fill="#2E6FB0" stroke="#24598F" stroke-width="1"/>`);
      parts.push(`<text x="${bx}" y="${by + 4}" text-anchor="middle" font-size="13" font-weight="700" fill="#FFFFFF">${xml(p.num)}</text>`);
    }
    const tx = p.x + (p.num != null ? 40 : 14), tw = p.w - (p.num != null ? 50 : 24);
    const lines = fcWrap(n.label, tw);
    const sy = p.cy - (lines.length - 1) * 8 + 4;
    lines.forEach((ln, li) => parts.push(`<text x="${tx + tw / 2}" y="${sy + li * PM_LINE_H}" text-anchor="middle" font-size="13" font-weight="600" fill="#234">${xml(ln)}</text>`));
  }
  const heading = title || spec.title;
  const headingSvg = heading ? `<text x="${width / 2}" y="34" text-anchor="middle" font-size="16" font-weight="700" fill="#0A4F8C">${xml(heading)}</text>` : '';
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(width * RENDER_SCALE)}" height="${Math.round(height * RENDER_SCALE)}" viewBox="0 0 ${width} ${height}" font-family="Arial,sans-serif" font-size="12">
${defs}
<rect width="${width}" height="${height}" fill="#FFF"/>
${headingSvg}
${parts.join('\n')}
</svg>`;
}

export function processMapMetrics(spec = {}) {
  const L = layoutProcessMap(spec);
  return { width: Math.round(L.width * RENDER_SCALE), height: Math.round(L.height * RENDER_SCALE) };
}

// ──────────────────────────────────────────────────────────────
// Multi-pane ALV (v10) — Split / Tabstrip / Sequence
//
// Many ABAP programs render two or more ALV grids on one screen:
//   · Docking + Splitter container (top + bottom)        — ZMMR_DEMO_23
//   · Side-by-side grids                                 — comparison reports
//   · Tabstrip pages each carrying their own grid        — multi-aspect viewers
// A single-grid PNG can never capture the click-to-drill interaction
// readers need to understand the program. v10 introduces composite ALV
// rendering: each pane gets its own grid + title bar, panes are stacked
// with an interaction caption + ↓ arrow between them so the user-visible
// flow ("double-click row in top → bottom refreshes") is documented in
// the image itself, not buried in prose elsewhere in the spec.
//
// Schema (within ALV_IMAGE_SPEC):
//   {
//     layout: 'split-vertical' | 'split-horizontal' | 'tabstrip',
//     interaction: '상단 더블클릭 → 하단 갱신',  // caption between panes
//     panes: [
//       { title, columns, sampleRows, maxRows },             // populated pane
//       { title, columns, sampleRows: [], placeholder },     // dynamic / empty pane
//     ],
//   }
// Backward compat: when `panes` is absent the legacy single-pane shape
// `{columns, sampleRows, maxRows}` continues to work.
// ──────────────────────────────────────────────────────────────

// Strip <?xml ?> + outer <svg ...> ... </svg> wrapper so the inner
// content can be re-anchored inside a parent SVG via <g transform>.
function extractInnerSvg(svgString) {
  return svgString
    .replace(/<\?xml[^>]*\?>\s*/, '')
    .replace(/^<svg[^>]*>\s*/, '')
    .replace(/<\/svg>\s*$/, '');
}

// Per-pane visual constants — kept here so multipaneAlvMetrics() and
// renderMultipaneAlvSVG() stay in lockstep (any change to one MUST
// change the other to keep the rasterizer viewport sized correctly).
const PANE_TITLE_H   = 24;
const PANE_GAP       = 8;
const PANE_INTER_H   = 28;
const PANE_PLACE_H   = 60;
const PANE_PAD_TOP   = 10;
const PANE_PAD_BOT   = 10;
const SIDE_DIVIDER_W = 4;    // vertical bar width between left/right panes
const SIDE_CANVAS_W  = 1400; // total canvas width for split-vertical layouts

function paneIsEmpty(p) {
  return !p?.treeRows && (!Array.isArray(p?.sampleRows) || p.sampleRows.length === 0);
}
function paneInnerMetrics(p, allocW) {
  if (p?.treeRows) {
    const rowH = 22;
    return { width: allocW || 560, height: p.treeRows.length * rowH + 10 };
  }
  if (paneIsEmpty(p) && p?.placeholder) return { width: allocW || 900, height: PANE_PLACE_H };
  // alvLayoutMetrics() answers in rendered pixels (× RENDER_SCALE); a pane
  // is laid out in the parent's viewBox units, so undo the scale here.
  // Using the scaled size padded every multi-pane image with empty space.
  const m = alvLayoutMetrics({ columns: p?.columns || [], sampleRows: p?.sampleRows || [], maxRows: p?.maxRows });
  return { width: Math.round(m.width / RENDER_SCALE), height: Math.round(m.height / RENDER_SCALE) };
}

// ── ALV Tree inner SVG renderer ────────────────────────────────
// Renders CL_GUI_ALV_TREE hierarchy (no outer <svg> wrapper — used
// inside a parent SVG via <g transform>).
// treeRows: [{ level: 0|1|2, label: string, expanded?: bool, selected?: bool }]
function renderAlvTreeInnerSVG({ treeRows = [], paneW = 560 } = {}) {
  const rowH = 22;
  const parts = [];
  treeRows.forEach((row, i) => {
    const lv = row.level || 0;
    const y  = i * rowH;
    const indent = 10 + lv * 16;
    const isLeaf = lv >= 2;
    const icon = isLeaf
      ? (row.selected ? '●' : '○')
      : (row.expanded === false ? '▶' : '▼');
    const textFill  = row.selected ? '#1F5AA0' : (lv === 0 ? '#0A4F8C' : '#222');
    const iconFill  = isLeaf ? (row.selected ? '#1F5AA0' : '#666') : textFill;
    const fontW     = lv === 0 ? '700' : '400';
    if (row.selected) {
      parts.push(`<rect x="0" y="${y}" width="${paneW}" height="${rowH}" fill="#D4E6F5"/>`);
    } else if (i % 2 === 1) {
      parts.push(`<rect x="0" y="${y}" width="${paneW}" height="${rowH}" fill="#F5F9FC"/>`);
    }
    parts.push(`<text x="${indent}" y="${y + 15}" font-size="11" fill="${iconFill}">${xml(icon)}</text>`);
    parts.push(`<text x="${indent + 14}" y="${y + 15}" font-size="11" fill="${textFill}" font-weight="${fontW}">${xml(row.label || '')}</text>`);
  });
  return parts.join('\n');
}

export function multipaneAlvMetrics({ panes = [], layout = 'split-horizontal', splitRatio = [40, 60] } = {}) {
  if (!panes.length) return { width: 900, height: 100 };

  // ── split-vertical: side-by-side (left | right) ────────────────
  if (layout === 'split-vertical' && panes.length === 2) {
    const totalW = SIDE_CANVAS_W;
    const leftW  = Math.round(totalW * splitRatio[0] / 100);
    const rightW = totalW - leftW - SIDE_DIVIDER_W;
    const leftM  = paneInnerMetrics(panes[0], leftW);
    const rightM = paneInnerMetrics(panes[1], rightW);
    const rightNatW = rightM.width;
    const rightScale = rightNatW > rightW ? rightW / rightNatW : 1;
    const rightRenderH = Math.ceil(rightM.height * rightScale);
    const bodyH  = Math.max(leftM.height, rightRenderH);
    const capH   = 36; // always reserve caption row
    const tbH    = sideToolbarH(panes, leftW, rightW);
    const rawH   = PANE_PAD_TOP + PANE_TITLE_H + tbH + bodyH + capH + PANE_PAD_BOT;
    return { width: Math.round(totalW * RENDER_SCALE), height: Math.round(rawH * RENDER_SCALE) };
  }

  // ── split-horizontal (default): vertical stacking ──────────────
  const { w, h } = stackedSize(panes);
  return { width: Math.round(w * RENDER_SCALE), height: Math.round(h * RENDER_SCALE) };
}

// Stacked layout size in viewBox units (unscaled).
function stackedSize(panes) {
  const w = stackedWidth(panes);
  let h = PANE_PAD_TOP;
  panes.forEach((p, i) => {
    h += PANE_TITLE_H + barHeight(barButtons(p), w - 20) + paneInnerMetrics(p).height;
    if (i < panes.length - 1) h += PANE_GAP + PANE_INTER_H;
  });
  return { w, h: h + PANE_PAD_BOT };
}

// Canvas width of a stacked multi-pane ALV: the widest grid, or the widest
// toolbar when a pane's buttons need more room than its grid.
function stackedWidth(panes) {
  let w = 900;
  for (const p of panes) {
    w = Math.max(w, paneInnerMetrics(p).width);
    const bar = barButtons(p);
    if (bar.length) w = Math.max(w, Math.min(SCREEN_MAX_W, barNeedW(bar) + 20));
  }
  return w;
}
// Toolbar row of a side-by-side pair: one height for both, so the grids align.
function sideToolbarH(panes, leftW, rightW) {
  return Math.max(barHeight(barButtons(panes[0]), leftW), barHeight(barButtons(panes[1]), rightW));
}

// ── Side-by-side renderer (split-vertical) ─────────────────────
function renderSideBySideAlvSVG({ panes = [], splitRatio = [40, 60], interaction = '', lang = 'ko', flowIndex } = {}) {
  const ps = paneStyle();
  const [leftPane, rightPane] = panes;
  const totalW = SIDE_CANVAS_W;
  const leftW  = Math.round(totalW * splitRatio[0] / 100);
  const rightW = totalW - leftW - SIDE_DIVIDER_W;
  const rightX = leftW + SIDE_DIVIDER_W;

  const leftBodyM  = paneInnerMetrics(leftPane, leftW);
  const rightBodyM = paneInnerMetrics(rightPane, rightW);
  const rightNatW  = rightBodyM.width;
  const rightScale = rightNatW > rightW ? rightW / rightNatW : 1;
  const rightRenderH = Math.ceil(rightBodyM.height * rightScale);
  const bodyH  = Math.max(leftBodyM.height, rightRenderH);
  const capH   = 36;
  const tbH    = sideToolbarH(panes, leftW, rightW);
  const totalH = PANE_PAD_TOP + PANE_TITLE_H + tbH + bodyH + capH + PANE_PAD_BOT;

  const titleY = PANE_PAD_TOP;
  const bodyY  = titleY + PANE_TITLE_H + tbH;
  const parts  = [];
  if (tbH) {
    parts.push(buttonBarSvg(0, titleY + PANE_TITLE_H, leftW, barButtons(leftPane), { variant: 'alv', lang, flowIndex }));
    parts.push(buttonBarSvg(rightX, titleY + PANE_TITLE_H, rightW, barButtons(rightPane), { variant: 'alv', lang, flowIndex }));
  }

  // Left title bar
  parts.push(anchored(anchorKey('pane', leftPane.title), `<rect x="0" y="${titleY}" width="${leftW}" height="${PANE_TITLE_H - 2}" fill="${ps.title}" stroke="${ps.titleLine}"/>`
    + `<text x="10" y="${titleY + PANE_TITLE_H - 9}" font-weight="700" fill="${ps.ink}">${xml(leftPane.title || 'Pane 1')}</text>`));
  // Left body frame
  parts.push(`<rect x="0" y="${bodyY}" width="${leftW}" height="${bodyH}" fill="${ps.body}" stroke="${ps.bodyLine}"/>`);
  if (leftPane.treeRows) {
    const treeSvg = renderAlvTreeInnerSVG({ treeRows: leftPane.treeRows, paneW: leftW });
    parts.push(`<g transform="translate(0, ${bodyY + 4})">${treeSvg}</g>`);
  } else if (paneIsEmpty(leftPane) && leftPane.placeholder) {
    parts.push(`<text x="${leftW / 2}" y="${bodyY + bodyH / 2 + 4}" text-anchor="middle" fill="#888" font-style="italic">${xml(leftPane.placeholder)}</text>`);
  } else {
    const innerSvg = renderAlvLayoutSVG({ columns: leftPane.columns || [], sampleRows: leftPane.sampleRows || [], maxRows: leftPane.maxRows, lang });
    parts.push(`<g transform="translate(0, ${bodyY})">${extractInnerSvg(innerSvg)}</g>`);
  }

  // Vertical divider
  parts.push(`<rect x="${leftW}" y="${titleY}" width="${SIDE_DIVIDER_W}" height="${PANE_TITLE_H - 2 + tbH + bodyH}" fill="${ps.divider}"/>`);

  // Right title bar
  parts.push(anchored(anchorKey('pane', rightPane.title), `<rect x="${rightX}" y="${titleY}" width="${rightW}" height="${PANE_TITLE_H - 2}" fill="${ps.title}" stroke="${ps.titleLine}"/>`
    + `<text x="${rightX + 10}" y="${titleY + PANE_TITLE_H - 9}" font-weight="700" fill="${ps.ink}">${xml(rightPane.title || 'Pane 2')}</text>`));
  // Right body frame
  parts.push(`<rect x="${rightX}" y="${bodyY}" width="${rightW}" height="${bodyH}" fill="${ps.body}" stroke="${ps.bodyLine}"/>`);
  if (rightPane.treeRows) {
    parts.push(`<g transform="translate(${rightX}, ${bodyY + 4})">${renderAlvTreeInnerSVG({ treeRows: rightPane.treeRows, paneW: rightW })}</g>`);
  } else if (paneIsEmpty(rightPane) && rightPane.placeholder) {
    parts.push(`<text x="${rightX + rightW / 2}" y="${bodyY + bodyH / 2 + 4}" text-anchor="middle" fill="#888" font-style="italic">${xml(rightPane.placeholder)}</text>`);
  } else {
    const innerSvg = renderAlvLayoutSVG({ columns: rightPane.columns || [], sampleRows: rightPane.sampleRows || [], maxRows: rightPane.maxRows, lang });
    if (rightScale < 1) {
      parts.push(`<svg x="${rightX}" y="${bodyY}" width="${rightW}" height="${rightRenderH}" viewBox="0 0 ${rightNatW} ${rightBodyM.height}" preserveAspectRatio="xMinYMin meet">`);
      parts.push(extractInnerSvg(innerSvg));
      parts.push(`</svg>`);
    } else {
      parts.push(`<g transform="translate(${rightX}, ${bodyY})">${extractInnerSvg(innerSvg)}</g>`);
    }
  }

  // Interaction caption
  const caption = interaction ? `← ${xml(interaction)} →` : `← ${xml(legendFor(lang).pane_caption)} →`;
  parts.push(`<text x="${totalW / 2}" y="${bodyY + bodyH + 22}" text-anchor="middle" font-size="12" fill="${ps.link}" font-weight="600">${caption}</text>`);

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(totalW * RENDER_SCALE)}" height="${Math.round(totalH * RENDER_SCALE)}" viewBox="0 0 ${totalW} ${totalH}" font-family="Arial,sans-serif" font-size="12">
<rect width="${totalW}" height="${totalH}" fill="${ps.page}"/>
${parts.join('\n')}
</svg>`;
}

export function renderMultipaneAlvSVG({ theme, ...rest } = {}) {
  const restore = useTheme(theme);
  try { return multipaneAlvSvg(rest); } finally { restore(); }
}
/** Pane chrome colours: title bar, body frame and divider. */
function paneStyle() {
  const P = TH || SIGNATURE;
  return P.flat
    ? { title: P.gridHeadTop, titleLine: P.gridLine, ink: P.ink, body: P.page, bodyLine: P.gridLine, divider: P.frameLine, link: P.link, page: P.page }
    : { title: '#E7E6E6', titleLine: '#888', ink: '#333', body: '#FFF', bodyLine: '#C8D4E2', divider: '#5A85AE', link: '#1F5AA0', page: '#FFF' };
}

function multipaneAlvSvg({ layout = 'split-horizontal', interaction = '', panes = [], splitRatio = [40, 60], lang = 'ko', flowIndex } = {}) {
  const ps = paneStyle();
  if (!panes.length) {
    return renderAlvLayoutSVG({ columns: [], sampleRows: [], lang });
  }

  // ── split-vertical: delegate to side-by-side renderer ──────────
  if (layout === 'split-vertical' && panes.length === 2) {
    return renderSideBySideAlvSVG({ panes, splitRatio, interaction, lang, flowIndex });
  }

  // ── split-horizontal (default): vertical stacking ──────────────
  const { w: totalW, h: totalH } = stackedSize(panes);

  let cursorY = PANE_PAD_TOP;
  const parts = [];
  panes.forEach((p, i) => {
    // Title bar (light grey + bold) — same palette as v8 grey headers.
    parts.push(anchored(anchorKey('pane', p.title), `<rect x="0" y="${cursorY}" width="${totalW}" height="${PANE_TITLE_H - 2}" fill="${ps.title}" stroke="${ps.titleLine}"/>`
      + `<text x="14" y="${cursorY + PANE_TITLE_H - 9}" font-weight="700" fill="${ps.ink}">${xml(p.title || `Pane ${i + 1}`)}</text>`));
    cursorY += PANE_TITLE_H;

    // The pane's own ALV toolbar, between its title and its grid.
    const bar = barButtons(p);
    if (bar.length) {
      parts.push(buttonBarSvg(10, cursorY, totalW - 20, bar, { variant: 'alv', lang, flowIndex }));
      cursorY += barHeight(bar, totalW - 20);
    }

    // Pane body — actual grid OR placeholder box.
    const m = paneInnerMetrics(p);
    if (p.treeRows) {
      parts.push(`<rect x="10" y="${cursorY}" width="${totalW - 20}" height="${m.height}" fill="${ps.body}" stroke="${ps.bodyLine}"/>`);
      parts.push(`<g transform="translate(10, ${cursorY + 4})">${renderAlvTreeInnerSVG({ treeRows: p.treeRows, paneW: totalW - 20 })}</g>`);
    } else if (paneIsEmpty(p) && p.placeholder) {
      parts.push(`<rect x="10" y="${cursorY}" width="${totalW - 20}" height="${m.height}" fill="#FAFAFA" stroke="#C8D4E2" stroke-dasharray="4,3"/>`);
      parts.push(`<text x="${totalW / 2}" y="${cursorY + m.height / 2 + 4}" text-anchor="middle" fill="#888" font-style="italic">${xml(p.placeholder)}</text>`);
    } else {
      const innerSvg = renderAlvLayoutSVG({ columns: p.columns || [], sampleRows: p.sampleRows || [], maxRows: p.maxRows, lang });
      parts.push(`<g transform="translate(0, ${cursorY})">${extractInnerSvg(innerSvg)}</g>`);
    }
    cursorY += m.height;

    // Interaction caption + ↓ arrow between consecutive panes.
    if (i < panes.length - 1) {
      cursorY += PANE_GAP;
      const caption = interaction
        ? `↓ ${xml(interaction)}`
        : `↓`;
      parts.push(`<text x="${totalW / 2}" y="${cursorY + 18}" text-anchor="middle" font-size="12" fill="${ps.link}" font-weight="600">${caption}</text>`);
      cursorY += PANE_INTER_H;
    }
  });

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(totalW * RENDER_SCALE)}" height="${Math.round(totalH * RENDER_SCALE)}" viewBox="0 0 ${totalW} ${totalH}" font-family="Arial,sans-serif" font-size="12">
<rect width="${totalW}" height="${totalH}" fill="${ps.page}"/>
${parts.join('\n')}
</svg>`;
}

// ──────────────────────────────────────────────────────────────
// Rasterizer — headless Edge/Chrome/Chromium
// ──────────────────────────────────────────────────────────────

// ──────────────────────────────────────────────────────────────
// ALV screen buttons (v14) — GUI status (PAI) bar + ALV grid toolbar
// ──────────────────────────────────────────────────────────────
// A report's output screen is more than its grid: the GUI status puts
// function codes on the application toolbar (handled in PAI), and the ALV
// TOOLBAR event adds buttons to the grid itself (handled in USER_COMMAND).
// Both are drawn here, above the grid, so the image shows what a user can
// press. Schema (all optional; without them the grid renders as before):
//
//   alv.screen   = { title?, status?, buttons: [Button] }   // GUI status → PAI
//   alv.toolbar  = [Button | '|']                           // ALV grid toolbar
//   alv.panes[i].toolbar = [Button | '|']                   // per pane, multi-grid
//   alv.standardToolbar / panes[i].standardToolbar = true   // generic ALV icons first
//   Button = { code, label?, icon?, flow?: false }          // no label → icon-only
//
// A button whose `code` has an entry in image-spec.buttonFlows carries a
// numbered badge; the same number heads that button's own flow image. A flow
// may also claim other buttons through `codes[]` (batch / cancel variants of
// the same business stage) — they carry the same badge.
// ──────────────────────────────────────────────────────────────

const BTN_TEXT = {
  ko: { pai: 'PAI', alv: 'ALV', note: '번호가 붙은 버튼은 버튼별 처리 흐름이 따로 있습니다', flowAlv: 'ALV 버튼', flowPai: 'PAI 기능' },
  en: { pai: 'PAI', alv: 'ALV', note: 'Numbered buttons have their own process flow', flowAlv: 'ALV button', flowPai: 'PAI function' },
  ja: { pai: 'PAI', alv: 'ALV', note: '番号付きのボタンには個別の処理フローがあります', flowAlv: 'ALVボタン', flowPai: 'PAI機能' },
};
const btnText = (lang) => BTN_TEXT[lang] || BTN_TEXT.ko;

// Glyphs that every Windows / macOS / Linux headless browser font carries.
const BTN_ICONS = {
  create: '+', add: '+', new: '+', insert: '+', delete: '✕', remove: '✕',
  cancel: '⊘', reject: '⊘', refresh: '↻', exit: '⇤', back: '←', execute: '▶',
  run: '▶', undo: '↶', save: '✓', check: '✓', confirm: '✓', print: '⎙',
  export: '⇩', download: '⇩', upload: '⇧', filter: '▽', sort: '⇅', sum: 'Σ',
  detail: '☰', display: '☰', mail: '✉', edit: '✎', change: '✎', copy: '⧉',
  okay: '✓', system_save: '✓', simulate: '◔', transport: '⇄', delivery: '⇨',
  payment: '¤', disconnect: '⊗', operator: '±', delete_row: '✕', insert_row: '+',
  list: '☰', convert: '⇆', release: '⚑', history: '↺', import: '⇲', receipts: '▤',
  document: '▤', order: '▤', material: '▣', select: '☑', search: '⌕', find: '⌕',
  information: 'ℹ', info: 'ℹ', warning: '⚠', calendar: '▦', date: '▦', total: 'Σ',
  expand: '⊞', collapse: '⊟', link: '⛓', attachment: '⎘', unlocked: '⊙', locked: '⊗',
  next: '›', previous: '‹', first: '«', last: '»', reject_all: '⊘', post: '⇨',
};
// SAP icon names as the GUI status / ALV toolbar define them (ICON_REFRESH,
// ICON_TRANSPORT, …) map onto the keywords above, so a writer can copy the
// icon from GetGuiStatus (TEXT_NAME) instead of guessing a keyword.
const SAP_ICON_ALIAS = {
  red_light: 'reject', green_light: 'check', led_green: 'check', led_red: 'reject',
  create: 'create', select_all: 'check', deselect_all: 'cancel', display_text: 'display',
  execute_object: 'execute', system_undo: 'undo', te_receipts: 'receipts', biw_report: 'list',
  import_transport_request: 'import', import_all_requests: 'import', export_transport_request: 'export',
  list_box: 'list', overview: 'list', history_note: 'history', booking_ok: 'post', posting: 'post',
  doc_item_detail: 'detail', select_detail: 'detail', ws_truck: 'delivery', delivery_2: 'delivery',
};
/** A compound SAP icon name (`system_undo`, `te_receipts`) falls back to a word of it that has a glyph. */
function iconByWord(key) {
  const words = key.split('_').filter(Boolean);
  for (const w of [words[0], ...words.slice(1).reverse()]) {
    if (BTN_ICONS[w]) return BTN_ICONS[w];
    if (BTN_ICONS[w?.replace(/s$/, '')]) return BTN_ICONS[w.replace(/s$/, '')];
  }
  return '';
}
const STD_ALV_BUTTONS = ['detail', 'sort', 'filter', 'sum', 'export'].map(icon => ({ icon, std: true }));

const TB_ROW_H = 32, TB_BTN_H = 22, TB_PAD_X = 10, TB_GAP = 6, TB_CAPTION_W = 44, TB_SEP_W = 8;
const SCREEN_TITLE_H = 28, SCREEN_NOTE_H = 26, SCREEN_MAX_W = 1600, GRID_TITLE_H = 22;

function btnIcon(b) {
  let key = String(b.icon || '').toLowerCase();
  if (key.startsWith('icon_')) {
    key = key.slice(5);
    key = SAP_ICON_ALIAS[key] || key;
    // An SAP icon without a drawable glyph draws no icon rather than its name.
    return BTN_ICONS[key] || iconByWord(key);
  }
  if (BTN_ICONS[key]) return BTN_ICONS[key];
  return key && [...String(b.icon)].length <= 2 ? String(b.icon) : '';
}
function btnWidth(b) {
  if (b.sep) return TB_SEP_W;
  const icon = btnIcon(b);
  if (!b.label) return 26;
  return Math.ceil(approxTextWidthPx(b.label)) + 20 + (icon ? 16 : 0);
}
function normalizeButtons(list) {
  return (Array.isArray(list) ? list : [])
    .map(b => (b === '|' || b?.type === 'separator' ? { sep: true }
      : typeof b === 'string' ? { code: b, label: b }
      : b && typeof b === 'object' ? b : null))
    .filter(Boolean);
}
function barButtons(owner) {
  const custom = normalizeButtons(owner?.toolbar);
  if (!custom.length && !owner?.standardToolbar) return [];
  return [...(owner?.standardToolbar ? [...STD_ALV_BUTTONS, { sep: true }] : []), ...custom];
}
/** One-row width a bar would need; used to widen the canvas before wrapping. */
function barNeedW(items) {
  return TB_PAD_X * 2 + TB_CAPTION_W + items.reduce((s, b) => s + btnWidth(b) + TB_GAP, 0);
}
/** `label` shortened with an ellipsis to fit `px`. */
function fitLabel(label, px) {
  const text = String(label);
  if (approxTextWidthPx(text) <= px) return text;
  const chars = [...text];
  while (chars.length > 1 && approxTextWidthPx(`${chars.join('')}…`) > px) chars.pop();
  return `${chars.join('')}…`;
}
function layoutButtonBar(items, width) {
  const rows = [[]];
  let x = TB_PAD_X + TB_CAPTION_W;
  // A button never outgrows its bar — a narrow side-by-side pane otherwise
  // pushed a long label into the neighbouring pane. Its label is ellipsized.
  const maxW = Math.max(26, width - TB_PAD_X * 2 - TB_CAPTION_W);
  for (const b of items) {
    const w = Math.min(btnWidth(b), maxW);
    if (x + w > width - TB_PAD_X && rows[rows.length - 1].length) {
      rows.push([]);
      x = TB_PAD_X + TB_CAPTION_W;
    }
    rows[rows.length - 1].push({ b, x, w });
    x += w + TB_GAP;
  }
  return { rows, height: items.length ? rows.length * TB_ROW_H : 0 };
}
function barHeight(items, width) { return items.length ? layoutButtonBar(items, width).height : 0; }

/** A button bar at (x0, y0), `width` wide. variant 'pai' = grey, 'alv' = blue. */
/** Lookup key of a button's flow: a PAI and an ALV button may share a code. */
const flowKey = (source, code) => `${source === 'pai' ? 'pai' : 'alv'}:${code}`;
const isRenderableFlow = (f) => Boolean(f?.code && f.flow && Array.isArray(f.flow.nodes) && f.flow.nodes.length);

/**
 * Every button a flow belongs to: its own `code` first, then `codes[]`. A
 * string in `codes` is a button on the flow's own bar; `{ code, source }`
 * links a button on the other bar (a PAI flow that an ALV button also runs).
 * One stage flow can so badge its batch and cancel variants too.
 */
export function flowButtonKeys(f) {
  if (!f?.code) return [];
  const extra = (Array.isArray(f.codes) ? f.codes : [])
    .map(c => (typeof c === 'string' ? { code: c, source: f.source } : c && typeof c === 'object' ? c : null))
    .filter(c => c?.code);
  return [{ code: f.code, source: f.source }, ...extra]
    .map(c => ({ code: c.code, source: c.source === 'pai' ? 'pai' : 'alv', key: flowKey(c.source, c.code) }));
}

/**
 * `buttonFlows` → Map(flowKey → number). The number is the entry's position
 * in the array (1-based), so badges, file names and the Markdown headings a
 * writer numbers by position all agree even when an entry is unusable; an
 * unusable entry simply has no badge (and buttonSchemaWarnings says why).
 * Codes linked through `codes[]` carry the same number.
 */
export function buildFlowIndex(buttonFlows) {
  const index = new Map();
  (Array.isArray(buttonFlows) ? buttonFlows : []).forEach((f, i) => {
    if (!isRenderableFlow(f)) return;
    for (const { key } of flowButtonKeys(f)) if (!index.has(key)) index.set(key, i + 1);
  });
  return index;
}

function buttonBarSvg(x0, y0, width, items, { variant, lang, flowIndex, dock = 'top' }) {
  if (!items.length) return '';
  const T = btnText(lang);
  const { rows, height } = layoutButtonBar(items, width);
  // A modal dialog box carries its application toolbar at its bottom edge,
  // buttons flush right: shift every row to end at the right padding.
  if (dock === 'bottom') {
    for (const row of rows) {
      const last = row[row.length - 1];
      const shift = last ? width - TB_PAD_X - (last.x + last.w) : 0;
      if (shift > 0) for (const cell of row) cell.x += shift;
    }
  }
  const pai = variant === 'pai';
  const P = TH || SIGNATURE;
  const sig = P.flat;
  const edgeY = dock === 'bottom' ? y0 : y0 + height;
  const parts = [
    sig
      // Signature: the GUI status is the flat application toolbar; the ALV toolbar sits on the screen background.
      ? `<rect x="${x0}" y="${y0}" width="${width}" height="${height}" fill="${pai ? P.toolbar : P.page}"/><line x1="${x0}" y1="${edgeY}" x2="${x0 + width}" y2="${edgeY}" stroke="${pai ? P.toolbarLine : P.cellLine}"/>`
      : `<rect x="${x0}" y="${y0}" width="${width}" height="${height}" fill="${pai ? '#EEF2F6' : '#F7F9FB'}" stroke="#C8D4E2"/>`,
    `<rect x="${x0 + 6}" y="${y0 + (TB_ROW_H - 16) / 2}" width="${TB_CAPTION_W - 12}" height="16" rx="3" fill="${sig ? P.muted : pai ? '#56657A' : '#2E6FB0'}"${sig ? ' fill-opacity="0.55"' : ''}/>`,
    `<text x="${x0 + TB_CAPTION_W / 2}" y="${y0 + TB_ROW_H / 2 + 4}" text-anchor="middle" font-size="10" font-weight="700" fill="#FFF">${xml(pai ? T.pai : T.alv)}</text>`,
  ];
  rows.forEach((row, r) => {
    const by = y0 + r * TB_ROW_H + (TB_ROW_H - TB_BTN_H) / 2;
    for (const { b, x, w } of row) {
      const bx = x0 + x;
      if (b.sep) {
        parts.push(`<line x1="${bx + w / 2}" y1="${by + 2}" x2="${bx + w / 2}" y2="${by + TB_BTN_H - 2}" stroke="${sig ? P.gridLine : '#AAB6C3'}"/>`);
        continue;
      }
      const style = sig
        // Signature: application-toolbar buttons are flat; ALV toolbar buttons are small framed buttons.
        ? (pai ? { fill: 'none', stroke: 'none', ink: P.ink } : { fill: P.pushTop, stroke: P.gridLine, ink: b.std ? P.muted : P.ink })
        : b.std ? { fill: '#FFFFFF', stroke: '#C8D4E2', ink: '#6B7C8D' }
        : pai ? { fill: '#FFFFFF', stroke: '#9AA7B5', ink: '#2B3A4A' }
        : { fill: '#EAF2FB', stroke: '#2E6FB0', ink: '#1F4E79' };
      const start = parts.length;
      parts.push(`<rect x="${bx}" y="${by}" width="${w}" height="${TB_BTN_H}" rx="${sig ? 2 : 4}" fill="${style.fill}" stroke="${style.stroke}"/>`);
      const icon = btnIcon(b);
      const cy = by + TB_BTN_H / 2 + 4;
      if (!b.label) {
        parts.push(`<text x="${bx + w / 2}" y="${cy}" text-anchor="middle" font-size="12" font-weight="700" fill="${style.ink}">${xml(icon || '•')}</text>`);
      } else {
        let tx = bx + 10;
        if (icon) {
          parts.push(`<text x="${tx + 5}" y="${cy}" text-anchor="middle" font-size="12" font-weight="700" fill="${style.ink}">${xml(icon)}</text>`);
          tx += 16;
        }
        parts.push(`<text x="${tx}" y="${cy}" font-size="11.5" fill="${style.ink}">${xml(fitLabel(b.label, bx + w - 10 - tx))}</text>`);
      }
      const n = b.code && !b.std ? flowIndex?.get(flowKey(variant, b.code)) : undefined;
      if (n) parts.push(badgeSvg(bx, by, w, n));
      const key = anchorKey(pai ? 'pai' : 'alv', b.code || b.label || (b.std ? `std-${b.icon}` : ''));
      parts.push(anchored(key, parts.splice(start).join('')));
    }
  });
  return parts.join('');
}

// ──────────────────────────────────────────────────────────────
// Dynpro elements above the grid (v15) — alv.screen.fields
// ──────────────────────────────────────────────────────────────
// A screen often carries its own input fields, checkboxes, output text and
// push buttons between the GUI status and the ALV container (condition
// fields + an Apply button, say). They are drawn in source order and wrap
// like a button bar. A push button sends a PAI function code, so it carries
// a flow badge exactly like a status button.
//
//   Field = { type: 'input', label?, value?, width? } | { type: 'checkbox', label, checked? }
//         | { type: 'output', value } | { type: 'pushbutton', code, label?, icon?, flow? }
const FLD_ROW_H = 30, FLD_GAP = 14, FLD_BOX_H = 20;

function normalizeFields(list) {
  return (Array.isArray(list) ? list : []).filter(f => f && typeof f === 'object');
}
function fieldWidth(f) {
  const type = f.type || 'input';
  if (type === 'pushbutton') return btnWidth(f);
  if (type === 'checkbox') return 20 + Math.ceil(approxTextWidthPx(f.label || ''));
  if (type === 'output') return Math.ceil(approxTextWidthPx(String(f.value ?? ''))) + 8;
  const box = Math.max(56, Math.ceil(approxTextWidthPx(String(f.value ?? ''))) + 18, Number(f.width) || 0);
  return (f.label ? Math.ceil(approxTextWidthPx(f.label)) + 8 : 0) + box;
}
function fieldsNeedW(items) {
  return TB_PAD_X * 2 + items.reduce((s, f) => s + fieldWidth(f) + FLD_GAP, 0);
}
function layoutFields(items, width) {
  const rows = [[]];
  let x = TB_PAD_X;
  for (const f of items) {
    const w = Math.min(fieldWidth(f), width - TB_PAD_X * 2);
    if (x + w > width - TB_PAD_X && rows[rows.length - 1].length) { rows.push([]); x = TB_PAD_X; }
    rows[rows.length - 1].push({ f, x, w });
    x += w + FLD_GAP;
  }
  return rows;
}
function fieldsHeight(items, width) {
  return items.length ? layoutFields(items, width).length * FLD_ROW_H + 8 : 0;
}
/** Orange number badge at a button's top-right corner. */
function badgeSvg(bx, by, w, n) {
  return `<circle cx="${bx + w - 1}" cy="${by + 1}" r="8" fill="#D9730D" stroke="#FFF" stroke-width="1.2"/>`
    + `<text x="${bx + w - 1}" y="${by + 4.5}" text-anchor="middle" font-size="10" font-weight="700" fill="#FFF">${n}</text>`;
}
function screenFieldsSvg(x0, y0, width, items, { flowIndex }) {
  if (!items.length) return '';
  const P = TH || SIGNATURE;
  const sig = P.flat;
  const ink = sig ? P.ink : '#2B3A4A';
  const rows = layoutFields(items, width);
  const parts = [sig
    ? `<rect x="${x0}" y="${y0}" width="${width}" height="${rows.length * FLD_ROW_H + 8}" fill="${P.page}"/>`
    : `<rect x="${x0}" y="${y0}" width="${width}" height="${rows.length * FLD_ROW_H + 8}" fill="#FAFBFC" stroke="#DCE3EA"/>`];
  rows.forEach((row, r) => {
    const by = y0 + 4 + r * FLD_ROW_H + (FLD_ROW_H - FLD_BOX_H) / 2;
    const ty = by + FLD_BOX_H / 2 + 4;
    for (const { f, x, w } of row) {
      const bx = x0 + x;
      const type = f.type || 'input';
      const start = parts.length;
      if (type === 'pushbutton') {
        const pbInk = sig ? P.ink : '#5C4A0A';
        if (sig) {
          const id = gradId('fldpb');
          parts.push(`<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${P.pushTop}"/><stop offset="1" stop-color="${P.pushBot}"/></linearGradient></defs>`
            + `<rect x="${bx}" y="${by}" width="${w}" height="${FLD_BOX_H}" rx="2" fill="url(#${id})" stroke="${P.pushLine}"/>`);
        } else {
          parts.push(`<rect x="${bx}" y="${by}" width="${w}" height="${FLD_BOX_H}" rx="4" fill="#FFF7D6" stroke="#B89B2E"/>`);
        }
        const icon = btnIcon(f);
        let tx = bx + 10;
        if (icon) { parts.push(`<text x="${tx + 5}" y="${ty}" text-anchor="middle" font-size="12" font-weight="700" fill="${pbInk}">${xml(icon)}</text>`); tx += 16; }
        parts.push(`<text x="${tx}" y="${ty}" font-size="11.5" fill="${pbInk}">${xml(fitLabel(f.label || f.code || '', bx + w - 10 - tx))}</text>`);
        const n = f.code ? flowIndex?.get(flowKey('pai', f.code)) : undefined;
        if (n) parts.push(badgeSvg(bx, by, w, n));
      } else if (type === 'checkbox') {
        parts.push(`<rect x="${bx}" y="${by + 3}" width="14" height="14" rx="${sig ? 0 : 2}" fill="#FFF" stroke="${sig ? P.inputLine : '#7A8896'}"/>`);
        if (f.checked) parts.push(`<text x="${bx + 7}" y="${by + 15}" text-anchor="middle" font-size="12" font-weight="700" fill="${sig ? P.ink : '#1F4E79'}">✓</text>`);
        parts.push(`<text x="${bx + 20}" y="${ty}" font-size="11.5" fill="${ink}">${xml(f.label || '')}</text>`);
      } else if (type === 'output') {
        parts.push(`<text x="${bx}" y="${ty}" font-size="11.5" font-weight="700" fill="${sig ? P.ink : '#1F4E79'}">${xml(String(f.value ?? ''))}</text>`);
      } else {
        let bxBox = bx;
        if (f.label) {
          parts.push(`<text x="${bx}" y="${ty}" font-size="11.5" fill="${ink}">${xml(f.label)}</text>`);
          bxBox += Math.ceil(approxTextWidthPx(f.label)) + 8;
        }
        const bw = bx + w - bxBox;
        parts.push(`<rect x="${bxBox}" y="${by}" width="${bw}" height="${FLD_BOX_H}" fill="#FFFFFF" stroke="${sig ? P.inputLine : '#9AA7B5'}"/>`);
        parts.push(`<text x="${bxBox + 6}" y="${ty}" font-size="11.5" font-family="Consolas,monospace" fill="${ink}">${xml(fitLabel(String(f.value ?? ''), bw - 10))}</text>`);
      }
      parts.push(anchored(anchorKey('fld', f.name || f.code || f.label), parts.splice(start).join('')));
    }
  });
  return parts.join('');
}

/** Whether any button drawn for this ALV carries a flow badge. */
function hasFlowBadge(alv, flowIndex) {
  if (!flowIndex?.size) return false;
  const alvButtons = [
    ...normalizeButtons(alv?.toolbar),
    ...(Array.isArray(alv?.panes) ? alv.panes.flatMap(p => normalizeButtons(p?.toolbar)) : []),
  ];
  const paiButtons = [
    ...normalizeButtons(alv?.screen?.buttons),
    ...normalizeFields(alv?.screen?.fields).filter(f => f.type === 'pushbutton'),
  ];
  return paiButtons.some(b => b.code && flowIndex.has(flowKey('pai', b.code)))
    || alvButtons.some(b => b.code && flowIndex.has(flowKey('alv', b.code)));
}

/**
 * The output screen: optional GUI-status title + PAI bar, optional ALV
 * toolbar (single grid; multi-pane grids draw their own per pane), then the
 * grid itself. With no buttons and no screen it returns the grid unchanged,
 * so older image-specs render exactly as before.
 */
export function renderAlvScreenSVG(alv = {}, { lang = 'ko', flowIndex = new Map(), theme } = {}) {
  const restore = useTheme(theme ?? alv.theme);
  try { return alvScreenSvg(alv, { lang, flowIndex }); } finally { restore(); }
}

function alvScreenSvg(alv, { lang, flowIndex }) {
  const P = TH || SIGNATURE;
  const sig = P.flat;
  const isMultipane = Array.isArray(alv.panes) && alv.panes.length > 0;
  const screen = alv.screen && typeof alv.screen === 'object' ? alv.screen : null;
  // A popup with only fields and buttons (a confirmation, an input dialog)
  // has no grid: draw its title, bar and fields without an empty table.
  const noGrid = !isMultipane && screen && !(Array.isArray(alv.columns) && alv.columns.length);
  // Modal dialog box (CALL SCREEN … STARTING AT, status type P): its application
  // toolbar sits at the bottom edge, buttons flush right, inside a window frame.
  const modal = Boolean(screen && (screen.modal === true || screen.type === 'dialog'));
  const inner = isMultipane
    ? renderMultipaneAlvSVG({ ...alv, lang, flowIndex })
    : noGrid ? '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="8" viewBox="0 0 480 8"></svg>'
    : renderAlvLayoutSVG({ ...alv, lang });
  const pai = normalizeButtons(screen?.buttons);
  const fields = normalizeFields(screen?.fields);
  const grid = isMultipane ? [] : barButtons(alv);
  const note = hasFlowBadge(alv, flowIndex);
  // SET_GRID_TITLE / layout grid_title: a bar on top of a single grid.
  const gridTitle = !isMultipane && !noGrid && alv.gridTitle ? String(alv.gridTitle) : "";
  if (!screen && !grid.length && !note && !gridTitle) return inner;

  const vb = inner.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/);
  const innerW = Number(vb[1]), innerH = Number(vb[2]);
  // Bars and fields wrap within SCREEN_MAX_W; the grid itself is never cut.
  const W = Math.max(innerW, Math.min(SCREEN_MAX_W, Math.max(pai.length ? barNeedW(pai) : 0,
    fields.length ? fieldsNeedW(fields) : 0, grid.length ? barNeedW(grid) + 20 : 0,
    gridTitle ? Math.ceil(approxTextWidthPx(gridTitle)) + 40 : 0)));
  const titleH = screen ? SCREEN_TITLE_H : 0;
  const paiH = barHeight(pai, W);
  const fieldsH = fieldsHeight(fields, W);
  const gridH = barHeight(grid, W - 20);
  const noteH = note ? SCREEN_NOTE_H : 0;
  const gtH = gridTitle ? GRID_TITLE_H + 10 : 0;
  const H = titleH + paiH + fieldsH + (gridH ? gridH + 10 : 0) + gtH + innerH + noteH;
  const parts = [];
  let y = 0;
  if (screen) {
    parts.push(anchored('title', sig ? sigTitleBar(gradId('scrtitle'), 0, 0, W, titleH, screen.title || '')
      : `<rect x="0" y="0" width="${W}" height="${titleH}" fill="#1F4E79"/>`
      + `<text x="12" y="${titleH / 2 + 5}" font-size="13" font-weight="700" fill="#FFF">${xml(screen.title || '')}</text>`));
    if (screen.status) {
      const sw = approxTextWidthPx(screen.status) + 16;
      parts.push(sig
        ? `<rect x="${W - sw - 10}" y="6" width="${sw}" height="16" rx="3" fill="#FFFFFF" fill-opacity="0.45" stroke="${P.frameLine}"/>`
          + `<text x="${W - sw / 2 - 10}" y="18" text-anchor="middle" font-size="10.5" fill="${P.titleInk}">${xml(screen.status)}</text>`
        : `<rect x="${W - sw - 10}" y="6" width="${sw}" height="16" rx="3" fill="#FFFFFF" fill-opacity="0.18" stroke="#9FC3E7"/>`
          + `<text x="${W - sw / 2 - 10}" y="18" text-anchor="middle" font-size="10.5" fill="#FFF">${xml(screen.status)}</text>`);
    }
    y += titleH;
  }
  if (paiH && !modal) { parts.push(buttonBarSvg(0, y, W, pai, { variant: 'pai', lang, flowIndex })); y += paiH; }
  if (fieldsH) { parts.push(screenFieldsSvg(0, y, W, fields, { flowIndex })); y += fieldsH; }
  if (gridH) { parts.push(buttonBarSvg(10, y + 10, W - 20, grid, { variant: 'alv', lang, flowIndex })); y += gridH + 10; }
  if (gtH) {
    const gw = W - 20;
    parts.push(anchored("gridtitle", `<rect x="10" y="${y + 10}" width="${gw}" height="${GRID_TITLE_H}" rx="${sig ? 0 : 3}" fill="${sig ? P.gridHeadTop : '#EAF0F6'}" stroke="${sig ? P.gridLine : '#C8D4E2'}"/>`
      + `<text x="20" y="${y + 10 + GRID_TITLE_H / 2 + 4}" font-size="12" font-weight="700" fill="${sig ? P.ink : '#1F4E79'}">${xml(fitLabel(gridTitle, gw - 20))}</text>`));
    y += gtH;
  }
  parts.push(`<svg x="0" y="${y}" width="${innerW}" height="${innerH}" viewBox="0 0 ${innerW} ${innerH}">${extractInnerSvg(inner)}</svg>`);
  y += innerH;
  if (paiH && modal) { parts.push(buttonBarSvg(0, y, W, pai, { variant: 'pai', lang, flowIndex, dock: 'bottom' })); y += paiH; }
  if (modal) parts.push(`<rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" fill="none" stroke="${sig ? P.frameLine : '#9AA7B5'}"/>`);
  if (noteH) {
    parts.push(`<circle cx="18" cy="${y + noteH / 2}" r="7" fill="#D9730D"/><text x="18" y="${y + noteH / 2 + 3.5}" text-anchor="middle" font-size="9.5" font-weight="700" fill="#FFF">n</text>`);
    parts.push(`<text x="32" y="${y + noteH / 2 + 4}" font-size="11" fill="#555">${xml(btnText(lang).note)}</text>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(W * RENDER_SCALE)}" height="${Math.round(H * RENDER_SCALE)}" viewBox="0 0 ${W} ${H}" font-family="Arial,sans-serif" font-size="12">
<rect width="${W}" height="${H}" fill="${sig ? P.page : '#FFF'}"/>
${parts.join('\n')}
</svg>`;
}

/** Pixel size an SVG string declares — keeps the rasterizer viewport exact. */
function svgPixelSize(svg) {
  const m = svg.match(/<svg[^>]*\swidth="(\d+)"[^>]*\sheight="(\d+)"/);
  return m ? { width: Number(m[1]), height: Number(m[2]) } : { width: 900, height: 400 };
}

/**
 * Consistency checks between the ALV buttons and image-spec.buttonFlows —
 * printed by render-md-images so a writer sees a missing flow before the
 * spec ships. Navigation-only buttons opt out with `flow: false`.
 */
export function buttonSchemaWarnings(spec = {}) {
  const warns = [];
  const alv = spec.alv || {};
  // A string button ("BACK") is shorthand for a label-only, navigation-only
  // button: it cannot carry `flow: false`, so it is never asked for a flow.
  const tag = (list, source, bar) => (Array.isArray(list) ? list : [])
    .map(raw => ({ raw, b: normalizeButtons([raw])[0] }))
    .filter(({ b }) => b && !b.sep && !b.std)
    .map(({ raw, b }) => ({ ...b, source, bar, shorthand: typeof raw === 'string' }));
  // Every screen's buttons: the main output screen (alv) and each further
  // screen in `screens` (popups and other dynpros). Push buttons among the
  // screen fields send PAI function codes, like the GUI status buttons.
  const screenButtons = (s, id) => [
    ...tag(s?.screen?.buttons, 'pai', `pai@${id}`),
    ...tag(normalizeFields(s?.screen?.fields).filter(f => f.type === 'pushbutton'), 'pai', `fields@${id}`),
    ...tag(s?.toolbar, 'alv', `grid@${id}`),
    ...(Array.isArray(s?.panes) ? s.panes.flatMap((p, i) => tag(p?.toolbar, 'alv', `pane${i}@${id}`)) : []),
  ];
  const buttons = [
    ...screenButtons(alv, 'main'),
    ...(Array.isArray(spec.screens) ? spec.screens.flatMap((s, i) => screenButtons(s, s?.dynnr || `screen${i}`)) : []),
  ];
  const where = (source) => (source === 'pai' ? 'PAI' : 'ALV');

  // A code repeated within one bar is a mistake; the same code on two grids
  // (each with its own REFRESH) is normal and shares one flow.
  const seenButtons = new Set();
  const seenInBar = new Set();
  for (const b of buttons) {
    if (!b.code) continue;
    const barKey = `${b.bar}:${b.code}`;
    if (seenInBar.has(barKey)) warns.push(`${where(b.source)} button "${b.code}" appears twice in the same toolbar`);
    seenInBar.add(barKey);
    seenButtons.add(flowKey(b.source, b.code));
  }

  const flows = Array.isArray(spec.buttonFlows) ? spec.buttonFlows : [];
  const seenFlows = new Set();
  flows.forEach((f, i) => {
    const n = i + 1;
    if (!f?.code) { warns.push(`buttonFlows #${n} has no code — it cannot be matched to a button`); return; }
    if (f.codes !== undefined && !Array.isArray(f.codes)) warns.push(`buttonFlows #${n} "${f.code}" has a "codes" that is not an array — it is ignored`);
    else if (Array.isArray(f.codes) && flowButtonKeys(f).length !== f.codes.length + 1) warns.push(`buttonFlows #${n} "${f.code}" has a "codes" entry without a code — use "CODE" or { "code", "source" }`);
    flowButtonKeys(f).forEach(({ code, source, key }, j) => {
      const what = j === 0 ? `"${code}"` : `links "${code}", which`;
      if (seenFlows.has(key)) warns.push(`buttonFlows #${n} ${what} repeats an earlier ${where(source)} flow — only the first is used`);
      seenFlows.add(key);
      if (!seenButtons.has(key)) warns.push(`buttonFlows #${n} ${what} (source "${source}") has no matching button in ${source === 'pai' ? 'screen.buttons / screen.fields' : 'toolbar / panes[].toolbar'} of alv or screens[]`);
    });
    if (!isRenderableFlow(f)) warns.push(`buttonFlows #${n} "${f.code}" has no drawable flow — "flow" must be { nodes: [..at least one..], edges }`);
  });

  const index = buildFlowIndex(flows);
  for (const b of buttons) {
    if (!b.code || b.flow === false || b.shorthand) continue;
    if (!index.has(flowKey(b.source, b.code))) {
      warns.push(`${where(b.source)} button "${b.code}" has no usable buttonFlows entry — add its business flow, list it in the "codes" of the flow it shares, or set "flow": false if it only navigates (BACK / EXIT / REFRESH)`);
    }
  }
  return warns;
}

function findBrowser() {
  const candidates = platform() === 'win32'
    ? [
      // Edge (modern x64 install path) — Win11 default location since 2022.
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      // Edge (legacy WOW6432 install path) — older Win10 / downgraded installs.
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      // Chrome (both bitness variants).
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    ]
    : platform() === 'darwin'
      ? [
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      ]
      : ['google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge'];
  for (const p of candidates) {
    if (p.includes('/') || p.includes('\\')) {
      if (existsSync(p)) return p;
    } else {
      const r = spawnSync('which', [p]);
      if (r.status === 0 && r.stdout?.toString().trim()) return p;
    }
  }
  return null;
}

// ──────────────────────────────────────────────────────────────
// PNG top-left crop — used by rasterizeSvgToPng to strip the browser-
// chrome reservation that Chrome/Edge subtracts from --window-size.
// Pure zlib + Buffer, no native deps.
// ──────────────────────────────────────────────────────────────
const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();
function pngCrc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const payload = Buffer.concat([typeBuf, data]);
  const lenBuf = Buffer.alloc(4); lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4); crcBuf.writeUInt32BE(pngCrc32(payload), 0);
  return Buffer.concat([lenBuf, payload, crcBuf]);
}
/**
 * Crop an 8-bit, non-interlaced PNG to its top-left (targetW × targetH).
 * All PNG filter modes (None/Sub/Up/Average/Paeth) reference only LEFT
 * and ABOVE pixels, so keeping the top-left rectangle with its original
 * filter bytes is lossless — no need to re-filter the scanlines.
 * Chrome/Edge headless screenshots are always 8-bit RGB/RGBA non-interlaced
 * so this covers every case rasterizeSvgToPng produces. Throws on unknown
 * PNG shape; caller falls back to returning the unprocessed buffer.
 */
function cropPngTopLeft(pngBuf, targetW, targetH) {
  if (!pngBuf.slice(0, 8).equals(PNG_SIG)) throw new Error('not a PNG');
  let idx = 8;
  let ihdr = null;
  const idatParts = [];
  const preChunks = [];
  while (idx < pngBuf.length) {
    const len = pngBuf.readUInt32BE(idx);
    const type = pngBuf.toString('ascii', idx + 4, idx + 8);
    const data = pngBuf.slice(idx + 8, idx + 8 + len);
    if (type === 'IHDR') ihdr = data;
    else if (type === 'IDAT') idatParts.push(data);
    else if (type === 'IEND') break;
    else if (idatParts.length === 0) preChunks.push({ type, data });
    idx += 8 + len + 4;
  }
  if (!ihdr || idatParts.length === 0) throw new Error('invalid PNG');
  const width = ihdr.readUInt32BE(0);
  const height = ihdr.readUInt32BE(4);
  const bitDepth = ihdr.readUInt8(8);
  const colorType = ihdr.readUInt8(9);
  const interlace = ihdr.readUInt8(12);
  if (bitDepth !== 8 || interlace !== 0) throw new Error('unsupported PNG variant');
  const bppMap = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
  const bpp = bppMap[colorType];
  if (!bpp) throw new Error('unsupported PNG color type ' + colorType);
  if (targetW >= width && targetH >= height) return pngBuf;
  const cropW = Math.min(targetW, width);
  const cropH = Math.min(targetH, height);
  const raw = inflateSync(Buffer.concat(idatParts));
  const oldRowBytes = 1 + width * bpp;
  const newRowBytes = 1 + cropW * bpp;
  const newRaw = Buffer.alloc(cropH * newRowBytes);
  for (let r = 0; r < cropH; r++) {
    newRaw[r * newRowBytes] = raw[r * oldRowBytes];
    raw.copy(newRaw, r * newRowBytes + 1, r * oldRowBytes + 1, r * oldRowBytes + 1 + cropW * bpp);
  }
  const newIdat = deflateSync(newRaw);
  const newIhdr = Buffer.from(ihdr);
  newIhdr.writeUInt32BE(cropW, 0);
  newIhdr.writeUInt32BE(cropH, 4);
  const parts = [PNG_SIG, pngChunk('IHDR', newIhdr)];
  for (const c of preChunks) parts.push(pngChunk(c.type, c.data));
  parts.push(pngChunk('IDAT', newIdat));
  parts.push(pngChunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(parts);
}

// ──────────────────────────────────────────────────────────────
// Browser-chrome compensation.
//
// Even in headless mode, Chrome/Edge reserves pixels for the title bar,
// tab strip, omnibox, and scrollbar gutter, so a `--window-size=W,H`
// produces an INNER viewport of ~(W-24) × (H-92). Probed on Edge 147
// (both legacy `--headless` and `--headless=new`) — and the same
// subtraction has been present since Chrome 60+ on Windows.
//
// Result (without compensation): a 900×328 window renders the first
// 876×236 pixels of content, and the remaining 64w × 92h area of the
// screenshot is painted with body background (white). Users reported it
// as "image cut off halfway with blank below".
//
// Fix: pad the window by (W_SLACK, H_SLACK) — both generous (~1.5× the
// observed miss) to absorb version drift — then crop the resulting PNG
// back to exactly the requested W × H. The chrome-reserved area is
// outside the crop box, so users see a pixel-perfect target-size PNG.
// ──────────────────────────────────────────────────────────────
const CHROME_W_SLACK = 40;
const CHROME_H_SLACK = 140;

export async function rasterizeSvgToPng(svg, { width, height } = {}) {
  const browser = findBrowser();
  if (!browser) return null;
  const dir = mkdtempSync(join(tmpdir(), 'sc4sap-svg-'));
  try {
    const htmlPath = join(dir, 'in.html');
    const pngPath = join(dir, 'out.png');
    // INLINE the SVG into the HTML body (rather than <img src="in.svg">)
    // so the browser paints it synchronously with the initial parse. This
    // eliminates a load-vs-paint race that could also clip the output.
    const svgInline = String(svg).replace(/^<\?xml[^?]*\?>\s*/, '');
    writeFileSync(
      htmlPath,
      `<!doctype html><html><head><meta charset="utf-8">`
        + `<style>html,body{margin:0;padding:0;background:#fff}svg{display:block}</style>`
        + `</head><body>${svgInline}</body></html>`,
      'utf8',
    );
    const fileUrl = 'file:///' + htmlPath.replace(/\\/g, '/');
    const winW = width + CHROME_W_SLACK;
    const winH = height + CHROME_H_SLACK;
    // Async spawn — allows the caller to Promise.all() multiple rasterize jobs
    // in parallel (selection + ALV) so two headless browsers run concurrently.
    await new Promise((resolve, reject) => {
      const child = spawn(browser, [
        '--headless', '--disable-gpu', '--hide-scrollbars',
        // Pin DPR=1 so --window-size pixels map 1:1 to the screenshot
        // regardless of the host's Windows display scaling (125 % / 150 %).
        '--force-device-scale-factor=1',
        '--default-background-color=FFFFFFFF',
        `--screenshot=${pngPath}`,
        `--window-size=${winW},${winH}`,
        fileUrl,
      ], { windowsHide: true, stdio: 'ignore' });
      const timer = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch { /* ignore */ }
        reject(new Error('headless browser timeout (30s)'));
      }, 30000);
      child.once('exit', (code) => {
        clearTimeout(timer);
        if (code === 0) resolve();
        else reject(new Error(`headless browser exited with code ${code}`));
      });
      child.once('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
    if (!existsSync(pngPath)) return null;
    const padded = readFileSync(pngPath);
    // Crop off the chrome-slack padding so callers get an exact W × H PNG.
    try {
      return cropPngTopLeft(padded, width, height);
    } catch {
      // On any unexpected PNG shape, fall back to the padded buffer rather
      // than losing the render entirely — oversized but visually complete.
      return padded;
    }
  } catch {
    return null;
  } finally {
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

/**
 * Convenience — render screens and optional process flow chart from a spec dict.
 * spec: { selection: { fields, optionFields, ... }, alv: { columns, sampleRows, maxRows? },
 *         processFlow?: string[], lang? }
 * Returns { selection: { pngBuffer, width, height } | null,
 *           alv: { ... } | null,
 *           processFlow: { ... } | null }.
 * Null values signal the caller to fall back to cell-border wireframes.
 *
 * `lang` is forwarded to all sub-renderers so the auto-derived legends
 * come out in the spec's language. When absent it defaults to 'ko' inside
 * the renderers, preserving backward-compatible behaviour.
 */
export async function renderScreenImages({ selection, alv, screens, processFlow, buttonFlows, lang = 'ko', theme } = {}, { renderButtonFlows = true, renderScreens = true } = {}) {
  const out = { selection: null, alv: null, processFlow: null, screens: [], buttonFlows: [] };
  // Buttons with their own flow keep their array position as their number;
  // the ALV image badges each button with it. The xlsx path passes
  // renderButtonFlows:false — it has no slot for them, so it keeps the badges
  // but skips a browser launch per flow.
  const flowIndex = buildFlowIndex(buttonFlows);
  const flows = renderButtonFlows
    ? (Array.isArray(buttonFlows) ? buttonFlows : [])
      .map((f, i) => ({ ...f, number: i + 1 }))
      .filter(f => isRenderableFlow(f) && flowIndex.get(flowKey(f.source, f.code)) === f.number)
    : [];
  // PARALLEL RENDERING — selection + ALV + processFlow rasterize concurrently.
  // Each rasterizeSvgToPng() spawns its own headless browser process, so
  // Promise.all() cuts wall-clock time roughly in half. Each task is
  // self-contained: a rasterize failure or timeout in one does not affect
  // the other — the output of the failed branch simply stays null and the
  // caller falls back to the cell-border wireframe for that section only.
  const tasks = [];
  if (selection) {
    tasks.push((async () => {
      try {
        const svg = renderSelectionScreenSVG({ ...selection, lang, theme });
        // Use the shared metrics helper so we stay in lockstep with the
        // renderer's actual layout — avoids the bug where a longer label
        // widened the SVG but the viewport stayed at 900 and cropped it.
        const { width, height } = selectionScreenMetrics(selection);
        const png = await rasterizeSvgToPng(svg, { width, height });
        if (png) out.selection = { pngBuffer: png, width, height };
      } catch { /* keep selection null → wireframe fallback */ }
    })());
  }
  // One output screen → PNG. Shared by the main screen (`alv`) and every
  // further screen in `screens` (popups, detail dynpros).
  const renderOutputScreen = async (spec) => {
    // v10: when `panes` is supplied we route to the multipane composer
    // (Split-ALV / Tabstrip / Sequence). Otherwise the legacy single-grid
    // path renders unchanged. The shape detection happens here, not at
    // the driver level, so existing per-spec drivers keep working as-is.
    // v14: renderAlvScreenSVG adds the GUI-status (PAI) bar and ALV
    // toolbars when the spec has them, and returns the plain grid
    // otherwise — so the viewport comes from the SVG's own size.
    const isMultipane = Array.isArray(spec.panes) && spec.panes.length > 0;
    // `standardToolbar` written at the top of a multi-pane ALV means the
    // panes that have a toolbar — a writer's natural reading of the flag.
    if (isMultipane && spec.standardToolbar) {
      spec = { ...spec, panes: spec.panes.map(p => (p?.toolbar?.length && p.standardToolbar === undefined ? { ...p, standardToolbar: true } : p)) };
    }
    const svg = renderAlvScreenSVG(spec, { lang, flowIndex, theme });
    const { width, height } = svg.includes('<svg x="0"')
      ? svgPixelSize(svg)
      : isMultipane ? multipaneAlvMetrics({ ...spec }) : alvLayoutMetrics(spec);
    const png = await rasterizeSvgToPng(svg, { width, height });
    return png ? { pngBuffer: png, width, height } : null;
  };
  if (alv) {
    tasks.push((async () => {
      try { out.alv = await renderOutputScreen(alv); } catch { /* keep alv null → wireframe fallback */ }
    })());
  }
  // v15: further screens a button opens (popups 0200/0300…, detail dynpros).
  const extraScreens = renderScreens && Array.isArray(screens) ? screens.filter(s => s && typeof s === 'object') : [];
  const screenResults = new Array(extraScreens.length).fill(null);
  extraScreens.forEach((s, i) => {
    tasks.push((async () => {
      try {
        const r = await renderOutputScreen(s);
        if (r) screenResults[i] = { dynnr: String(s.dynnr || `S${i + 1}`), title: s.screen?.title || '', ...r };
      } catch { /* this screen stays out; its Markdown table stands alone */ }
    })());
  });
  // processFlow accepts TWO shapes:
  //   · string[]          → legacy linear horizontal flow (back-compat)
  //   · { nodes, edges }  → v12 branching flowchart (Mermaid-style TD), the
  //                         richer form that mirrors the Markdown spec's flow
  //                         with decisions / exception side-paths / loop-backs.
  const isGraph = processFlow && !Array.isArray(processFlow) && Array.isArray(processFlow.nodes);
  if (isGraph || (Array.isArray(processFlow) && processFlow.length > 0)) {
    tasks.push((async () => {
      try {
        const svg = isGraph
          ? renderFlowchartSVG(processFlow, { lang })
          // xlsx embed path → horizontal orientation (user mandate 2026-05-24:
          // 가로 레이아웃 강제, 가시성 우선) for the legacy linear form.
          : renderProcessFlowSVG(processFlow, { lang, orientation: 'horizontal' });
        const { width, height } = isGraph
          ? flowchartMetrics(processFlow)
          : processFlowMetrics(processFlow, { orientation: 'horizontal' });
        const png = await rasterizeSvgToPng(svg, { width, height });
        if (png) out.processFlow = { pngBuffer: png, width, height };
      } catch { /* keep processFlow null → text fallback */ }
    })());
  }
  await Promise.all(tasks);
  out.screens = screenResults.filter(Boolean);

  // One flow image per business button, three browsers at a time — every
  // rasterize is a headless-browser launch, and a program can have a dozen.
  const T = btnText(lang);
  const results = new Array(flows.length).fill(null);
  let next = 0;
  const worker = async () => {
    while (next < flows.length) {
      const i = next++;
      const f = flows[i];
      try {
        const tag = f.source === 'pai' ? T.flowPai : T.flowAlv;
        const heading = `${f.number}. [${tag}] ${f.code}${f.label ? ` · ${f.label}` : ''}`;
        const svg = renderFlowchartSVG(f.flow, { lang, heading });
        const { width, height } = flowchartMetrics(f.flow);
        const png = await rasterizeSvgToPng(svg, { width, height });
        if (png) results[i] = { index: f.number, code: f.code, codes: flowButtonKeys(f).slice(1).map(c => c.code), source: f.source || 'alv', label: f.label || '', heading, flow: f.flow, pngBuffer: png, width, height };
      } catch { /* this button's flow stays null → its Markdown step list stands alone */ }
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, flows.length) }, worker));
  out.buttonFlows = results.filter(Boolean);
  return out;
}
