// Prints the section of CHANGELOG.md for one version; exits with 1 when there is none. The release workflow uses it for the text of the release page.
// Usage: node tools/release-notes.cjs <version>
const fs = require('node:fs');
const path = require('node:path');

const CHANGELOG = path.join(__dirname, '..', 'CHANGELOG.md');

function section(text, version) {
    const part = text.split(/^## /m).slice(1).find(p => p.split(/\s/, 1)[0] === version) ?? '';
    // a release page shows every line break: join the wrapped lines, except in fenced code (the odd pieces of the split)
    return part.replace(/^.*\n?/, '').trim().split(/(^ *```[^]*?^ *```)/m)
        .map((piece, i) => (i % 2 ? piece : piece.replace(/(?<=\S)\n *(?=\S)(?![-*+] |\d+[.)] |#+ |[>|]|```)/g, ' ')))
        .join('');
}

module.exports = { CHANGELOG, section };

if (require.main === module) {
    const version = process.argv[2];
    const notes = section(fs.readFileSync(CHANGELOG, 'utf8'), version);
    if (notes) {
        console.log(notes);
    } else {
        console.error(`CHANGELOG.md has no notes for version ${version}`);
        process.exitCode = 1;
    }
}
