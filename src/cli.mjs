#!/usr/bin/env node
/**
 * @file Command-line entry for dsh-ops-arm64.
 *
 * Subcommands: `status`, `apply`, `revert`, `list`. Every command exits with
 * a documented code so it composes in scripts.
 *
 * @module cli
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';
import {
  resolvePackageRoot, hostTarget, inspectPatches,
  applyPatches, backupFiles, restoreFromBackup, selectPatches,
} from './engine.mjs';

const NAME = 'dsh-ops-arm64';
const VERSION = JSON.parse(
  fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
).version;

/** Exit codes, documented in the README so callers can rely on them. */
const EXIT = {
  ok: 0,
  patchesPending: 1,
  usage: 2,
  unsupported: 3,
  internal: 4,
};

const USAGE = `${NAME} — make dsh-ops work on a platform upstream does not ship for

Usage
  dsh-ops-arm64 <command> [options]

Commands
  status     Report which patches are applied, pending, or stale.  (default)
  apply      Back up the originals, then apply every pending patch.
  revert     Restore the files saved by the last apply.
  list       Print the full patch set with titles and reasons.

Options
  --profile <name>   Resolve the package via \$DSH_HOME/profiles/<name>.
  --root <dir>       Point at a package directory (or a profile directory).
  --target <t>       Override the detected target, e.g. linux-arm64.
  --dry-run          With apply: report what would change, write nothing.
  --only <ids>       Comma-separated patch ids to restrict the run.
  --json             Machine-readable output on stdout.
  -h, --help         This text.
  -V, --version      Print the version.

Exit codes
  0  success / everything applied
  1  patches are pending (status only)
  2  usage error
  3  unsupported host, or the package was not found
  4  internal error while writing
`;

/**
 * Resolve the package root from the flags, preferring `--root` over `--profile`.
 * @param {{root?: string, profile?: string}} flags
 * @returns {string}
 */
function rootFrom(flags) {
  if (flags.root) return resolvePackageRoot(flags.root);
  const home = process.env.DSH_HOME;
  const profile = flags.profile;
  if (profile) {
    if (!home) throw new Error('--profile needs DSH_HOME to be set');
    return resolvePackageRoot(path.join(home, 'profiles', profile));
  }
  if (home) {
    const guess = path.join(home, 'profiles', 'web', 'node_modules', 'dsh-ops');
    if (fs.existsSync(guess)) return guess;
  }
  throw new Error('Pass --root <dir> or --profile <name> (and set DSH_HOME).');
}

/**
 * Render a state row for humans.
 * @param {string} state
 * @returns {string}
 */
function badge(state) {
  switch (state) {
    case 'applied': return 'applied ';
    case 'pending': return 'PENDING ';
    case 'conflict': return 'CONFLICT';
    case 'stale': return 'STALE   ';
    default: return 'MISSING ';
  }
}

/**
 * @param {string[]} argv
 */
function main(argv) {
  const { values: flags, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      profile: { type: 'string' },
      root: { type: 'string' },
      target: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      only: { type: 'string' },
      json: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
      version: { type: 'boolean', short: 'V', default: false },
    },
  });

  if (flags.help) {
    process.stdout.write(USAGE);
    return EXIT.ok;
  }
  if (flags.version) {
    process.stdout.write(VERSION + '\n');
    return EXIT.ok;
  }

  const command = positionals[0] ?? 'status';
  if (!['status', 'apply', 'revert', 'list'].includes(command) || positionals.length > 1) {
    process.stderr.write(`Unknown command or extra arguments: ${positionals.join(' ')}\n\n` + USAGE);
    return EXIT.usage;
  }
  if ((flags['dry-run'] && command !== 'apply') || (flags.only !== undefined && command === 'revert')) {
    process.stderr.write('--dry-run requires apply; --only is supported by apply, status and list.\n');
    return EXIT.usage;
  }
  const only = flags.only !== undefined ? flags.only.split(',').map(s => s.trim()).filter(Boolean) : undefined;

  const target = flags.target ?? hostTarget();
  const patches = selectPatches({ target, only });

  if (command === 'list') {
    if (flags.json) {
      process.stdout.write(JSON.stringify(patches, null, 2) + '\n');
      return EXIT.ok;
    }
    for (const p of patches) {
      process.stdout.write(`\n  ${p.id}  [${p.group}]\n`);
      process.stdout.write(`    file:  ${p.file}\n`);
      process.stdout.write(`    title: ${p.title}\n`);
      process.stdout.write(`    why:   ${p.why}\n`);
    }
    process.stdout.write(`\n  ${patches.length} patches for ${target}\n`);
    return EXIT.ok;
  }

  let root;
  try {
    root = rootFrom(flags);
  } catch (error) {
    process.stderr.write(String(error.message) + '\n');
    return EXIT.unsupported;
  }

  if (command === 'status') {
    const states = inspectPatches({ root, target, only });
    const pending = states.filter(s => s.state !== 'applied');

    if (flags.json) {
      process.stdout.write(JSON.stringify({ root, target, states }, null, 2) + '\n');
    } else {
      process.stdout.write(`\n  package  ${root}\n  target   ${target}\n\n`);
      for (const s of states) {
        process.stdout.write(`  [${badge(s.state)}] ${s.id.padEnd(24)} ${s.file}\n`);
      }
      process.stdout.write(
        pending.length === 0
          ? `\n  All ${states.length} patches are applied.\n`
          : `\n  ${pending.length} of ${states.length} patches need attention. Run: dsh-ops-arm64 apply\n`,
      );
    }
    return pending.length === 0 ? EXIT.ok : EXIT.patchesPending;
  }

  if (command === 'apply') {
    const backupDir = path.join(root, '.dsh-ops-arm64', target);
    let result = applyPatches({ root, target, dryRun: true, only });
    if (!flags['dry-run'] && result.failed.length === 0) {
      const saved = backupFiles({ root, target, backupDir, only });
      if (!flags.json && saved.length > 0) {
        process.stdout.write(`\n  saved ${saved.length} original file(s) to ${backupDir}\n`);
      }
      result = applyPatches({ root, target, only });
    } else if (!flags['dry-run']) {
      result = { ...result, applied: [], dryRun: false };
    }

    if (flags.json) {
      process.stdout.write(JSON.stringify({ root, target, ...result }, null, 2) + '\n');
    } else {
      process.stdout.write(`\n  ${result.dryRun ? 'would apply' : 'applied'} ${result.applied.length}, skipped ${result.skipped.length}, failed ${result.failed.length}\n`);
      for (const id of result.applied) process.stdout.write(`    + ${id}\n`);
      for (const f of result.failed) process.stdout.write(`    ! ${f.id}: ${f.reason}\n`);
      if (result.failed.length > 0) {
        process.stdout.write('\n  Nothing was written: a failed patch aborts the whole set.\n');
        process.stdout.write('  Usually this means upstream changed shape; update patch-source.mjs.\n');
      }
    }
    return result.failed.length > 0 ? EXIT.unsupported : EXIT.ok;
  }

  if (command === 'revert') {
    const backupDir = path.join(root, '.dsh-ops-arm64', target);
    const restored = restoreFromBackup({ root, backupDir, target });
    if (flags.json) {
      process.stdout.write(JSON.stringify({ root, restored }, null, 2) + '\n');
    } else if (restored.length === 0) {
      process.stdout.write('\n  No backup found; nothing to revert.\n');
      process.stdout.write('  Reinstall the plugin to restore pristine files.\n');
    } else {
      process.stdout.write(`\n  restored ${restored.length} file(s) from ${backupDir}\n`);
      for (const f of restored) process.stdout.write(`    - ${f}\n`);
    }
    return EXIT.ok;
  }

}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  process.stderr.write('error: ' + (error instanceof Error ? error.message : String(error)) + '\n');
  process.exitCode = error?.code === 'ERR_PATCH_SELECTION' || error?.code?.startsWith('ERR_PARSE_ARGS_')
    ? EXIT.usage : ['ERR_UNSUPPORTED_TARGET', 'ERR_BACKUP_SAFETY'].includes(error?.code)
      ? EXIT.unsupported : EXIT.internal;
}
