#!/usr/bin/env node
// check-orphan-css.mjs — Guard against orphan stylesheets in UI build output
// Exits 0 if all required CSS classes are present in build output; 1 otherwise.

import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';

const REQUIRED_CLASSES = ['riot-stage-root', 'riot-canvas'];
const UI_DIST = 'ui/dist/assets';

function main() {
  try {
    const files = readdirSync(UI_DIST).filter(f => f.endsWith('.css'));
    if (files.length === 0) {
      console.error('❌ No CSS files found in', UI_DIST);
      process.exit(1);
    }

    let allPassed = true;
    for (const cls of REQUIRED_CLASSES) {
      let found = false;
      for (const file of files) {
        const content = readFileSync(join(UI_DIST, file), 'utf8');
        if (content.includes(cls)) {
          console.log(`✅ Found "${cls}" in ${file}`);
          found = true;
          break;
        }
      }
      if (!found) {
        console.error(`❌ REQUIRED CLASS MISSING: "${cls}" not found in any CSS file`);
        allPassed = false;
      }
    }

    if (!allPassed) {
      console.error('\n💡 Fix: Ensure ui/src/styles.css imports riot-stage.css and rebuild with `bun run ui:build`');
      process.exit(1);
    }

    console.log('\n✅ All required CSS classes present in build output');
    process.exit(0);
  } catch (err) {
    console.error('❌ Check failed:', err.message);
    process.exit(1);
  }
}

main();