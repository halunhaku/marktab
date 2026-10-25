import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Turns a release-log entry into the body of the GitHub Release.
 *
 * `docs/release-log.md` is the record a maintainer already keeps for every version,
 * so the Release body is derived from it rather than written a second time in the
 * workflow. A tag without an entry is not an error the release should die on: the
 * caller falls back to GitHub's generated notes.
 *
 * Usage:
 *   node scripts/release-notes.mjs v3.2.0            # print the notes to stdout
 *   node scripts/release-notes.mjs v3.2.0 notes.md   # write them to a file
 */

const LOG_PATH = ['docs', 'release-log.md'];

export function extractReleaseNotes({ markdown, tag }) {
  if (!/^v\d+\.\d+\.\d+$/.test(tag ?? '')) {
    throw new Error('Tag must match vX.Y.Z.');
  }

  const heading = `## ${tag}`;
  const lines = markdown.split('\n');
  const start = lines.findIndex(line => line === heading || line.startsWith(`${heading} `));
  if (start === -1) {
    throw new Error(`docs/release-log.md has no "${heading}" section.`);
  }

  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    if (lines[index].startsWith('## ')) {
      end = index;
      break;
    }
  }

  const notes = lines.slice(start + 1, end).join('\n').trim();
  if (notes === '') {
    throw new Error(`The "${heading}" section in docs/release-log.md is empty.`);
  }
  return notes;
}

const isMain = process.argv[1]
  && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isMain) {
  const [tag, outFile] = process.argv.slice(2);
  try {
    const markdown = await readFile(path.join(process.cwd(), ...LOG_PATH), 'utf8');
    const notes = extractReleaseNotes({ markdown, tag });
    if (outFile) {
      await writeFile(outFile, `${notes}\n`);
      console.log(`Wrote ${notes.length} characters of release notes to ${outFile}.`);
    } else {
      console.log(notes);
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
