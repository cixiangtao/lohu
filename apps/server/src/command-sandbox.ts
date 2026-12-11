import { constants } from 'node:fs'
import { access, realpath } from 'node:fs/promises'
import { LocalizedError, type WorkPermissions } from '@lohu/protocol'

/** Builds the launcher argv separately from the operator's shell command and paths. */
export async function commandInvocation(command: string, directory: string, permissions?: WorkPermissions) {
  if (permissions?.sandbox === 'full' || !permissions) return { file: command, args: [], shell: true }
  const roots =
    permissions.sandbox === 'read-only' ? [] : [...new Set([directory, ...permissions.writableDirectories])]
  for (const root of roots) {
    if ((await realpath(root).catch(() => undefined)) !== root)
      throw new LocalizedError({ code: 'WORKSPACE_DIRECTORY_UNAVAILABLE' })
  }
  if (process.platform === 'darwin') {
    const file = '/usr/bin/sandbox-exec'
    await access(file, constants.X_OK).catch(unavailable)
    const profile = [
      '(version 1)',
      '(deny default)',
      '(allow file-read* file-map-executable process-exec* process-fork sysctl-read)',
      '(allow signal (target same-sandbox))',
      '(allow mach-lookup (global-name "com.apple.system.logger"))',
      '(allow file-write-data (literal "/dev/null"))',
      ...roots.map((_, i) => '(allow file-write* (subpath (param "ROOT' + i + '")))'),
    ].join('\n')
    return {
      file,
      args: [
        ...roots.flatMap((root, i) => ['-D', 'ROOT' + i + '=' + root]),
        '-p',
        profile,
        '/bin/sh',
        '-c',
        command,
      ],
      shell: false,
    }
  }
  if (process.platform === 'linux') {
    const file = '/usr/bin/bwrap'
    await access(file, constants.X_OK).catch(unavailable)
    return {
      file,
      args: [
        '--die-with-parent',
        '--unshare-all',
        '--new-session',
        '--cap-drop',
        'ALL',
        '--ro-bind',
        '/',
        '/',
        '--proc',
        '/proc',
        '--dev',
        '/dev',
        ...roots.flatMap((root) => ['--bind', root, root]),
        '--chdir',
        directory,
        '--',
        '/bin/sh',
        '-c',
        command,
      ],
      shell: false,
    }
  }
  return unavailable()
}

function unavailable(): never {
  throw new LocalizedError({ code: 'SANDBOX_UNAVAILABLE' })
}
