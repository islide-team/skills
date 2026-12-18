import { readFileSync } from 'node:fs';

export function skillFrontmatter(text) {
  return /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text.replace(/\r\n?/g, '\n'))?.[1];
}

export function canonicalSkillVersion(frontmatter) {
  const metadata = /^metadata:\n((?: {2}[^\n]*(?:\n|$))+)/m.exec(frontmatter ?? '')?.[1] ?? '';
  const versions = [...metadata.matchAll(/^ {2}version: "([0-9]+\.[0-9]+\.[0-9]+)"$/gm)];
  return versions.length === 1 ? versions[0][1] : undefined;
}

export function readSkillVersion() {
  let text;
  try {
    const bytes = readFileSync(new URL('../SKILL.md', import.meta.url));
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw Object.assign(new Error('Cannot read the installed SKILL.md'), { code: -1 });
  }
  const version = canonicalSkillVersion(skillFrontmatter(text));
  if (!version) {
    throw Object.assign(new Error('Cannot read metadata.version from the installed SKILL.md'), { code: -1 });
  }
  return version;
}
