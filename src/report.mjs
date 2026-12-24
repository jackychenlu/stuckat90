import { HOSTS } from './hosts.mjs';
import { findingText, stepText, ui, whereText } from './text.mjs';

const ENGINES = { unity: 'Unity', godot: 'Godot' };

const shorten = (href, { gameUrl, folder }) => {
  if (folder) return href; // already a path inside the folder
  const url = new URL(href);
  return url.origin === new URL(gameUrl).origin ? url.pathname : href;
};

function folderHeadline(report, lang, blockers) {
  if (blockers) return ui(lang, 'folderBad', blockers);
  return ui(lang, report.findings.some((f) => f.level === 'setup') ? 'folderSetup' : 'folderOk');
}

/** The report in words, ready for a terminal or a page. */
export function describe(report, lang) {
  const hostName = HOSTS[report.host]?.name ?? null;
  const blockers = report.findings.filter((f) => f.level === 'blocker').length;
  return {
    ok: report.ok,
    headline: report.folder ? folderHeadline(report, lang, blockers) : report.ok ? ui(lang, 'ok') : ui(lang, 'bad', blockers),
    hint: report.ok && !report.folder ? ui(lang, 'okHint') : null,
    summary: ui(lang, 'summary', ENGINES[report.engine] ?? ui(lang, 'unknownEngine'), hostName ?? ui(lang, report.folder ? 'noHost' : 'unknownHost'), report.files.length),
    frame: report.embeddedIn ? ui(lang, 'frame', report.gameUrl) : null,
    findings: report.findings.map((f) => ({
      id: f.id,
      level: f.level,
      label: ui(lang, f.level),
      ...findingText(lang, f),
      todo: ui(lang, 'todo'),
      files: f.files.slice(0, 5).map((href) => shorten(href, report)),
      more: f.files.length > 5 ? ui(lang, 'more', f.files.length - 5) : null,
    })),
    fixTitle: ui(lang, 'fix'),
    fixes: report.fixes.map((fix) => {
      const name = HOSTS[fix.host]?.name;
      return {
        text: fix.step ? stepText(lang, fix.step, name) : whereText(lang, report.folder && fix.where === 'unknown' ? 'unknown-folder' : fix.where),
        file: fix.file ?? null,
        code: fix.code ?? null,
        after: fix.after ? `${ui(lang, 'after')}: ${fix.after}` : null,
        tested: fix.tested && !fix.step ? ui(lang, `tested-${fix.tested}`, name) : null,
      };
    }),
  };
}

// Addresses and header values come from the page being checked. Keep control
// characters out of the terminal, where they could move the cursor or worse.
// eslint-disable-next-line no-control-regex
export const clean = (text) => text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, '?');

export function toText(report, lang, { color = false } = {}) {
  const paint = (n) => (s) => (color ? `\x1b[${n}m${s}\x1b[0m` : s);
  const bold = paint(1);
  const dim = paint(2);
  const tint = { blocker: paint(31), setup: paint(35), warning: paint(33), note: paint(36) };
  const mark = { blocker: '✗', setup: '→', warning: '!', note: '·' };
  const d = describe(report, lang);
  const lines = [(d.ok ? paint(32) : paint(31))(bold(clean(d.headline))), dim(clean(d.summary))];
  if (d.frame) lines.push(dim(clean(d.frame)));
  if (d.hint) lines.push('', d.hint);
  for (const f of d.findings) {
    lines.push('', `${tint[f.level](mark[f.level])} ${bold(clean(f.title))}  ${dim(f.label)}`, `  ${clean(f.why)}`, `  ${f.todo}: ${clean(f.action)}`);
    for (const file of f.files) lines.push(dim(`    ${clean(file)}`));
    if (f.more) lines.push(dim(`    ${f.more}`));
  }
  if (d.fixes.length) {
    lines.push('', bold(d.fixTitle));
    for (const fix of d.fixes) {
      lines.push('', clean(fix.text));
      if (fix.code) lines.push('', ...fix.code.split('\n').map((l) => `    ${clean(l)}`.trimEnd()));
      if (fix.after) lines.push('', fix.after);
      if (fix.tested) lines.push(dim(fix.tested));
    }
  }
  return `${lines.join('\n')}\n`;
}
