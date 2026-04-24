import { describe, it, expect } from 'vitest';
import { buildUpdateSpawnPlan } from './update-spawn.ts';

describe('buildUpdateSpawnPlan', () => {
  describe('non-Windows platforms', () => {
    it('passes execPath through unquoted with shell=false', () => {
      const plan = buildUpdateSpawnPlan('/usr/bin/node', '/repo/bin/cli.mjs', 'owner/repo', {
        global: false,
        platform: 'linux',
      });
      expect(plan).toEqual({
        command: '/usr/bin/node',
        args: ['/repo/bin/cli.mjs', 'add', 'owner/repo', '-y'],
        shell: false,
      });
    });

    it('preserves the -g flag for global updates', () => {
      const plan = buildUpdateSpawnPlan('/usr/bin/node', '/repo/bin/cli.mjs', 'owner/repo', {
        global: true,
        platform: 'darwin',
      });
      expect(plan.args).toEqual(['/repo/bin/cli.mjs', 'add', 'owner/repo', '-g', '-y']);
      expect(plan.shell).toBe(false);
    });

    it('does not quote whitespace-free paths even though they could contain dots', () => {
      const plan = buildUpdateSpawnPlan(
        '/Users/name/.nvm/versions/node/v22.0.0/bin/node',
        '/repo/bin/cli.mjs',
        'owner/repo',
        { global: false, platform: 'darwin' }
      );
      expect(plan.command).toBe('/Users/name/.nvm/versions/node/v22.0.0/bin/node');
      expect(plan.shell).toBe(false);
    });
  });

  describe('Windows platform — issue #941', () => {
    it('quotes execPath when it contains spaces (the C:\\Program Files\\nodejs case)', () => {
      const plan = buildUpdateSpawnPlan(
        'C:\\Program Files\\nodejs\\node.exe',
        'C:\\repo\\bin\\cli.mjs',
        'owner/repo',
        { global: false, platform: 'win32' }
      );
      expect(plan.shell).toBe(true);
      expect(plan.command).toBe('"C:\\Program Files\\nodejs\\node.exe"');
    });

    it('keeps execPath unquoted when it has no spaces', () => {
      const plan = buildUpdateSpawnPlan(
        'C:\\nodejs\\node.exe',
        'C:\\repo\\bin\\cli.mjs',
        'owner/repo',
        { global: false, platform: 'win32' }
      );
      expect(plan.shell).toBe(true);
      expect(plan.command).toBe('C:\\nodejs\\node.exe');
    });

    it('quotes args that contain whitespace too', () => {
      const plan = buildUpdateSpawnPlan(
        'C:\\Program Files\\nodejs\\node.exe',
        'C:\\Users\\Some User\\repo\\bin\\cli.mjs',
        'owner/repo',
        { global: true, platform: 'win32' }
      );
      expect(plan.command).toBe('"C:\\Program Files\\nodejs\\node.exe"');
      // The cliEntry path also has whitespace and must be quoted.
      expect(plan.args[0]).toBe('"C:\\Users\\Some User\\repo\\bin\\cli.mjs"');
      // Other args without whitespace stay raw.
      expect(plan.args[1]).toBe('add');
      expect(plan.args[2]).toBe('owner/repo');
      expect(plan.args[3]).toBe('-g');
      expect(plan.args[4]).toBe('-y');
    });

    it('escapes embedded double-quotes using cmd.exe convention', () => {
      const plan = buildUpdateSpawnPlan(
        'C:\\Some Path\\node.exe',
        'C:\\dir with "quote"\\cli.mjs',
        'owner/repo',
        { global: false, platform: 'win32' }
      );
      // Embedded `"` becomes `""` and the whole arg is wrapped in `"..."`.
      expect(plan.args[0]).toBe('"C:\\dir with ""quote""\\cli.mjs"');
    });
  });

  describe('argument order parity', () => {
    it('emits the same arg ordering on Windows as on POSIX (modulo quoting)', () => {
      const linux = buildUpdateSpawnPlan('/usr/bin/node', '/repo/bin/cli.mjs', 'owner/repo', {
        global: true,
        platform: 'linux',
      });
      const windows = buildUpdateSpawnPlan('/usr/bin/node', '/repo/bin/cli.mjs', 'owner/repo', {
        global: true,
        platform: 'win32',
      });
      // Strip quoting from windows to compare argument *order*.
      const stripQuotes = (s: string) => s.replace(/^"|"$/g, '');
      expect(windows.args.map(stripQuotes)).toEqual(linux.args);
    });
  });
});
