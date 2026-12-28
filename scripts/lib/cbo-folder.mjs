// The folder of a CBO package under <artifact base>/cbo/<MODULE>/ (common/multi-profile-artifact-resolution.md
// § Package folder names). A namespace package holds slashes, which a folder name cannot: /ABC/X ↔ ABC~X.
// "~" is safe in Windows paths, shells and links, and no Z / Y package name contains it. (Source files keep
// their own form, `#abc#x.incl.abap` — a `#` would cut a link to index.md.)

const clean = (s) => String(s || '').trim().toUpperCase();

/** "ZSD_MAIN" → "ZSD_MAIN", "/ABC/X" → "ABC~X", "/ABC/P+/ABC/Q" → "ABC~P+ABC~Q" */
export const packageFolder = (pkg) => clean(pkg).replace(/(^|\+\s*)\/([^/+]+)\/([^/+]+)/g, '$1$2~$3');

/** "ABC~X" → "/ABC/X"; every other name stays */
export const packageOfFolder = (folder) => clean(folder).replace(/^([^/~]+)~([^/~]+)$/, '/$1/$2');

/**
 * Names given on a command line. Git Bash on Windows turns an argument that starts with "/" (or has it after "=")
 * into a path — /ABC/X arrives as C:/Program Files/Git/ABC/X — so the folder form is taken too, also inside lists,
 * pairs and patterns: "ABC~X", "ABC~%", "ZP=ABC~X", "TABL:ABC~T". A rewritten path is refused with the right form.
 */
export function cliNames(text, option) {
  const s = String(text ?? '');
  if (/(?:^|[=,;:\s])[A-Z]:[\\/]/i.test(s)) {
    const [, ns, name] = s.match(/[\\/]([A-Z0-9_]+)[\\/]([A-Z0-9_%*$-]+)(?=$|[\s,;=])/i) || [, 'ABC', 'X'];
    throw new Error(`${option}: the shell turned a name that starts with "/" into a Windows path (${s}) — write ${ns}~${name} for /${ns}/${name}`);
  }
  return s.replace(/(^|[=,;:+\s])([A-Z0-9_]+)~([A-Z0-9_$%*])/gi, '$1/$2/$3');
}
