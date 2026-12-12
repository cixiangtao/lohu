import type { DatabaseSync } from 'node:sqlite'
import { validDisplayName, type Workspace, type WorkspaceAction } from '@lohu/protocol'
import { WorkspaceError } from '../contracts.ts'

export const workspaceOrder = 'sort_index IS NULL, sort_index, directory'

/** Change the project list without moving directories or rebinding existing sessions and schedules. */
export function openWorkspaceOrganization(
  db: DatabaseSync,
  defaultId: string,
  register: (directory: string) => Workspace,
) {
  const current = db.prepare('SELECT listed FROM workspaces WHERE id=? AND parent_id IS NULL AND id<>?')
  const projects = db.prepare(`
    SELECT id FROM workspaces WHERE listed=1 AND parent_id IS NULL AND id<>? ORDER BY ${workspaceOrder}
  `)
  const position = db.prepare('UPDATE workspaces SET sort_index=? WHERE id=?')
  const rename = db.prepare('UPDATE workspaces SET display_name=? WHERE id=?')
  const remove = db.prepare('UPDATE workspaces SET listed=0,sort_index=NULL WHERE id=?')
  const invalidate = db.prepare('UPDATE session_list_clock SET revision=revision+1')

  function write<T>(change: () => T) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = change()
      if (result) invalidate.run()
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  function organize(id: string, change: WorkspaceAction) {
    return write(() => {
      const row = current.get(id, defaultId)
      if (!row || (!row.listed && change.action !== 'remove')) return false
      switch (change.action) {
        case 'rename':
          if (!validDisplayName(change.name)) throw new WorkspaceError({ code: 'INVALID_DISPLAY_NAME' })
          rename.run(change.name.trim(), id)
          break
        case 'remove':
          remove.run(id)
          break
        case 'move': {
          const order = projects
            .all(defaultId)
            .map((row) => String(row.id))
            .filter((item) => item !== id)
          const index = order.indexOf(change.target)
          if (index < 0) throw new WorkspaceError({ code: 'INVALID_WORKSPACE_SELECTION' })
          order.splice(index + Number(change.after), 0, id)
          order.forEach((item, rank) => position.run(rank, item))
          break
        }
      }
      return true
    })
  }
  return { organize, add: (directory: string) => write(() => register(directory)) }
}
