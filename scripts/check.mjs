import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

function filesUnder(directory) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...filesUnder(path));
    else if (entry.isFile()) files.push(path);
  }
  return files;
}

execFileSync(process.execPath, ['scripts/verify-integrity.mjs'], { stdio: 'inherit' });
execFileSync(process.execPath, ['scripts/secret-scan.mjs'], { stdio: 'inherit' });

const roots = ['src', 'test', 'scripts'];
const codeFiles = roots.flatMap(filesUnder).filter((file) => file.endsWith('.mjs')).sort();
for (const file of codeFiles) {
  execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' });
}

const isTestFile = (file) => {
  const basename = file.slice(Math.max(file.lastIndexOf('/'), file.lastIndexOf('\\')) + 1);
  return /(?:\.(?:test|spec)|^test(?:-[^.]+)?)\.(?:cjs|mjs|js)$/.test(basename);
};
const testFiles = filesUnder('test').filter(isTestFile).sort();
if (testFiles.length === 0) throw new Error('No manifest-verified test files were found under test/.');
execFileSync(process.execPath, ['--test', ...testFiles], { stdio: 'inherit' });
