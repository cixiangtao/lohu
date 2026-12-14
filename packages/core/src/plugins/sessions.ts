import { EventEmitter } from 'node:events'
import { basename } from 'node:path'
import { journal } from './feed.ts'
import { branchFrom, migrateChatBranches, openChatBranches } from './chat-branches.ts'
import { openSessionAttention } from './session-attention.ts'
import { openSessionOrganization } from './session-organization.ts'
import { openWorkspaceOrganization, workspaceOrder } from './workspace-organization.ts'
import { openTurnQueue } from './turn-queue.ts'
import { openProjectHistory, openSessionSearch } from './project-history.ts'
import { openToolOutputs } from './tool-outputs.ts'
import { interruptedWork } from './work-checkpoint.ts'
import { createManagedWorkspace, discardManagedWorkspace } from './managed-workspace.ts'
import type { Context } from 'cordis'
import { DatabaseSync } from 'node:sqlite'
import {
  runNotice,
  SessionBusy,
  type AgentEvent,
  type Profile,
  type Run,
  type OutputPayload,
  type SessionStore,
} from '../contracts.ts'
import {
  attachmentPromptTitle,
  isChatAccess,
  messageText,
  runStatusForEvent,
  type WorkAccess,
  type WorkPermissions,
  type Workspace,
  type WorkSource,
} from '@lohu/protocol'

function encodePermissions({ access, writableDirectories, sandbox, requireRead }: WorkPermissions) {
  return JSON.stringify({
    access,
    writableDirectories,
    ...(requireRead && { requireRead: true }),
    ...(sandbox && sandbox !== 'workspace' && { sandbox }),
  })
}

function permissionsEvent(permissions: WorkPermissions): AgentEvent {
  const notice = { code: 'WORK_PERMISSIONS_UPDATED' } as const
  return { kind: 'work-permissions', permissions, text: messageText(notice), notice }
}

function workSource(row: { origin_session?: unknown; origin_run?: unknown }): WorkSource | undefined {
  if (typeof row.origin_session === 'string' && typeof row.origin_run === 'string')
    return { sessionId: row.origin_session, runId: row.origin_run }
}

export const sqliteSessions = {
  name: 'sqlite-sessions',
  provide: ['sessions'],
  apply(
    ctx: Context,
    {
      path,
      directory,
      managedRoot,
      legacyDefaultWorkspace,
      defaultWorkAccess,
    }: {
      path: string
      directory: string
      managedRoot?: string
      legacyDefaultWorkspace?: string
      defaultWorkAccess?: () => WorkAccess
    },
  ) {
    const db = new DatabaseSync(path)
    ctx.effect(() => () => db.close())
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 3000;
      CREATE TABLE IF NOT EXISTS workspaces (
        id TEXT PRIMARY KEY, directory TEXT NOT NULL UNIQUE, parent_id TEXT REFERENCES workspaces(id),
        listed INTEGER NOT NULL DEFAULT 1
      );
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY, mode TEXT NOT NULL DEFAULT 'chat', workspace_id TEXT REFERENCES workspaces(id)
      );
      CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY, session TEXT NOT NULL REFERENCES sessions(id), profile TEXT NOT NULL,
        prompt TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'running', owner INTEGER NOT NULL, started_at INTEGER
      );
      CREATE UNIQUE INDEX IF NOT EXISTS one_active_run ON runs(session) WHERE status = 'running';
      CREATE INDEX IF NOT EXISTS session_runs ON runs(session);
      CREATE TABLE IF NOT EXISTS review_baselines (run TEXT PRIMARY KEY REFERENCES runs(id),snapshot TEXT NOT NULL);
      CREATE TRIGGER IF NOT EXISTS clear_review_baseline AFTER UPDATE OF status ON runs
        WHEN NEW.status IN ('answer','error','cancelled') BEGIN DELETE FROM review_baselines WHERE run=NEW.id; END;
      CREATE TABLE IF NOT EXISTS events (run TEXT NOT NULL REFERENCES runs(id), data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS work_tasks (
        session TEXT PRIMARY KEY REFERENCES sessions(id),
        origin_session TEXT NOT NULL REFERENCES sessions(id),
        origin_run TEXT NOT NULL REFERENCES runs(id)
      );
      CREATE TABLE IF NOT EXISTS turn_queue (
        id TEXT PRIMARY KEY, session TEXT NOT NULL REFERENCES sessions(id), origin_run TEXT NOT NULL REFERENCES runs(id),
        fingerprint TEXT NOT NULL, value TEXT, receipt TEXT
      );
      CREATE INDEX IF NOT EXISTS pending_turns ON turn_queue(session) WHERE value IS NOT NULL;
      CREATE TABLE IF NOT EXISTS chat_edits (
        session TEXT PRIMARY KEY REFERENCES sessions(id),
        source_run TEXT NOT NULL REFERENCES runs(id),
        edited_run TEXT NOT NULL REFERENCES runs(id)
      );
      CREATE INDEX IF NOT EXISTS run_events ON events(run);
    `)
    const workspaceFrom = (row: Record<string, unknown>): Workspace => {
      const directory = String(row.directory)
      return {
        id: String(row.id),
        directory,
        name: typeof row.display_name === 'string' ? row.display_name : basename(directory) || directory,
        parentId: typeof row.parent_id === 'string' ? row.parent_id : undefined,
      }
    }
    function register(directory: string, parentId?: string, listed = true) {
      const row = db
        .prepare(`
        INSERT INTO workspaces(id, directory, parent_id, listed) VALUES (?, ?, ?, ?)
        ON CONFLICT(directory) DO UPDATE SET listed=max(workspaces.listed, excluded.listed)
        RETURNING id, directory, parent_id, display_name
      `)
        .get(crypto.randomUUID(), directory, parentId ?? null, Number(listed))
      return workspaceFrom(row!)
    }
    let defaultWorkspace: Workspace
    db.exec('BEGIN IMMEDIATE')
    try {
      const sessionColumns = db
        .prepare('PRAGMA table_info(sessions)')
        .all()
        .map(({ name }) => name)
      if (!sessionColumns.includes('mode')) {
        db.exec(`
          ALTER TABLE sessions ADD COLUMN mode TEXT NOT NULL DEFAULT 'chat';
          UPDATE sessions SET mode='work' WHERE id IN (SELECT session FROM work_tasks);
        `)
      }
      if (!sessionColumns.includes('workspace_id'))
        db.exec('ALTER TABLE sessions ADD COLUMN workspace_id TEXT REFERENCES workspaces(id)')
      if (!sessionColumns.includes('work_permissions'))
        db.exec('ALTER TABLE sessions ADD COLUMN work_permissions TEXT')
      if (!sessionColumns.includes('chat_access'))
        db.exec(
          "ALTER TABLE sessions ADD COLUMN chat_access TEXT NOT NULL DEFAULT 'ask' CHECK(chat_access IN ('ask','auto'))",
        )
      if (!sessionColumns.includes('display_title'))
        db.exec('ALTER TABLE sessions ADD COLUMN display_title TEXT')
      if (!sessionColumns.includes('pinned'))
        db.exec('ALTER TABLE sessions ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0')
      if (!sessionColumns.includes('archived'))
        db.exec('ALTER TABLE sessions ADD COLUMN archived INTEGER NOT NULL DEFAULT 0')
      if (defaultWorkAccess) {
        db.prepare(
          "UPDATE sessions SET work_permissions=? WHERE mode='work' AND work_permissions IS NULL",
        ).run(encodePermissions({ access: defaultWorkAccess(), writableDirectories: [] }))
      }
      const workspaceColumns = db
        .prepare('PRAGMA table_info(workspaces)')
        .all()
        .map(({ name }) => name)
      if (!workspaceColumns.includes('parent_id'))
        db.exec('ALTER TABLE workspaces ADD COLUMN parent_id TEXT REFERENCES workspaces(id)')
      if (!workspaceColumns.includes('display_name'))
        db.exec('ALTER TABLE workspaces ADD COLUMN display_name TEXT')
      if (!workspaceColumns.includes('sort_index'))
        db.exec('ALTER TABLE workspaces ADD COLUMN sort_index INTEGER')
      if (!workspaceColumns.includes('listed')) {
        db.exec('ALTER TABLE workspaces ADD COLUMN listed INTEGER NOT NULL DEFAULT 1')
        if (legacyDefaultWorkspace)
          db.prepare('UPDATE workspaces SET listed=0 WHERE directory=?').run(legacyDefaultWorkspace)
      }
      const runColumns = db
        .prepare('PRAGMA table_info(runs)')
        .all()
        .map(({ name }) => name)
      if (!runColumns.includes('started_at')) db.exec('ALTER TABLE runs ADD COLUMN started_at INTEGER')
      if (!runColumns.includes('model')) db.exec('ALTER TABLE runs ADD COLUMN model TEXT')
      if (!runColumns.includes('superseded_by'))
        db.exec('ALTER TABLE runs ADD COLUMN superseded_by TEXT REFERENCES runs(id)')
      db.exec(
        'CREATE INDEX IF NOT EXISTS superseded_runs ON runs(superseded_by) WHERE superseded_by IS NOT NULL',
      )
      db.exec('CREATE INDEX IF NOT EXISTS workspace_sessions ON sessions(workspace_id)')
      migrateChatBranches(db)
      const existing =
        managedRoot && managedRoot !== directory
          ? db
              .prepare('SELECT id, directory, parent_id, display_name FROM workspaces WHERE directory=?')
              .get(directory)
          : undefined
      const configuredWorkspace = existing ? workspaceFrom(existing) : register(directory)
      defaultWorkspace =
        managedRoot && managedRoot !== directory ? register(managedRoot) : configuredWorkspace
      if (db.prepare('SELECT 1 FROM sessions WHERE workspace_id IS NULL LIMIT 1').get()) {
        const legacyWorkspace =
          managedRoot && legacyDefaultWorkspace
            ? register(legacyDefaultWorkspace, undefined, false)
            : configuredWorkspace
        db.prepare('UPDATE sessions SET workspace_id=? WHERE workspace_id IS NULL').run(legacyWorkspace.id)
      }
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    const feed = journal(db)
    const reading = openSessionAttention(db)
    const outputs = openToolOutputs(db)
    const findWorkspace = db.prepare(
      'SELECT id, directory, parent_id, display_name FROM workspaces WHERE id=?',
    )
    function getWorkspace(id: string) {
      const row = findWorkspace.get(id)
      if (row) return workspaceFrom(row)
    }
    const updates = new EventEmitter()
    updates.setMaxListeners(0)
    const owner = db.prepare('SELECT session FROM runs WHERE id=?')
    const eventRows = db.prepare('SELECT data FROM events WHERE run = ? ORDER BY rowid')
    const readEvents = (id: string) =>
      eventRows.all(id).map(({ data }) => JSON.parse(String(data)) as AgentEvent)
    const runById = db.prepare('SELECT id, profile, model, prompt, status FROM runs WHERE session=? AND id=?')
    function readRun(row: Record<string, unknown>): Run {
      return {
        id: String(row.id),
        profile: row.profile as Profile,
        ...(typeof row.model === 'string' && { model: row.model }),
        prompt: String(row.prompt),
        status: row.status as Run['status'],
        events: readEvents(String(row.id)),
      }
    }
    const eventInsert = db.prepare(
      "INSERT INTO events(run, data) SELECT id, ? FROM runs WHERE id = ? AND status = 'running' AND owner = coalesce(?, owner)",
    )
    const insertRun = db.prepare(`
      INSERT INTO runs(id, session, profile, prompt, owner, started_at, model) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(session) WHERE status = 'running' DO NOTHING
    `)
    const updateStatus = db.prepare('UPDATE runs SET status = ? WHERE id = ?')
    function append(id: string, event: AgentEvent, payload?: OutputPayload, expectedOwner?: number) {
      db.exec('BEGIN IMMEDIATE')
      try {
        const inserted = eventInsert.run(JSON.stringify(event), id, expectedOwner ?? null)
        if (inserted.changes && payload) outputs.save(payload)
        const status = runStatusForEvent(event.kind)
        if (inserted.changes && status) updateStatus.run(status, id)
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
      updates.emit(String(owner.get(id)?.session))
    }
    // Recover runs left by an exited local process while respecting other live hosts.
    for (const row of db
      .prepare(`
      SELECT r.id, r.owner, s.mode FROM runs r JOIN sessions s ON s.id=r.session WHERE r.status = 'running'
    `)
      .all()) {
      const processId = Number(row.owner)
      try {
        process.kill(processId, 0)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') continue
        const id = String(row.id)
        const events = row.mode === 'work' ? readEvents(id) : []
        const canResume = events.some((event) => event.kind === 'work-start')
        append(
          id,
          canResume ? interruptedWork(events) : runNotice('error', { code: 'RUN_INTERRUPTED' }),
          undefined,
          processId,
        )
      }
    }
    const lastRun = db.prepare(
      'SELECT id, status FROM runs WHERE session=? AND superseded_by IS NULL ORDER BY rowid DESC LIMIT 1',
    )
    const writeTransition = db.prepare('INSERT INTO events(run, data) VALUES (?, ?)')
    const readChatAccess = db.prepare("SELECT chat_access FROM sessions WHERE id=? AND mode='chat'")
    const updateChatAccess = db.prepare(
      "UPDATE sessions SET chat_access=? WHERE id=? AND mode='chat' AND chat_access=?",
    )
    const readPermissions = db.prepare("SELECT work_permissions FROM sessions WHERE id=? AND mode='work'")
    const updatePermissions = db.prepare("UPDATE sessions SET work_permissions=? WHERE id=? AND mode='work'")
    const claimPaused = db.prepare('UPDATE runs SET status=?, owner=? WHERE id=?')
    const existingEdit = db.prepare(`
      SELECT r.session, r.prompt,
        (SELECT id FROM runs WHERE superseded_by=r.id ORDER BY rowid LIMIT 1) AS source_run
      FROM runs r WHERE r.id=?
    `)
    const editSource = db.prepare(`
      SELECT r.rowid AS position, r.status FROM runs r JOIN sessions s ON s.id=r.session
      WHERE r.id=? AND s.id=? AND s.mode='chat' AND r.superseded_by IS NULL
    `)
    const supersedeTurns = db.prepare(`
      UPDATE runs SET superseded_by=? WHERE session=? AND rowid>=? AND id<>? AND superseded_by IS NULL
    `)
    // A turn was visible when the source first ran if its replacement came after the source.
    const chatHistoryThrough = db.prepare(`
      SELECT r.id, r.profile, r.model, r.prompt, r.status FROM runs r
      JOIN runs source ON source.session=r.session
      LEFT JOIN runs replacement ON replacement.id=r.superseded_by
      WHERE source.session=? AND source.id=? AND r.rowid<=source.rowid
        AND (replacement.rowid IS NULL OR replacement.rowid>source.rowid)
      ORDER BY r.rowid
    `)
    const loadReview = db.prepare('SELECT snapshot FROM review_baselines WHERE run=?')
    const saveReview = db.prepare('INSERT OR IGNORE INTO review_baselines(run,snapshot) VALUES(?,?)')
    const queue = openTurnQueue(db, (id) => updates.emit(id))
    const store: SessionStore = {
      queue,
      forkChat: openChatBranches(db, readEvents, outputs.link, reading.inherit),
      reading,
      organize: openSessionOrganization(db),
      projectHistory: openProjectHistory(db, getWorkspace, readRun),
      sessionSearch: openSessionSearch(db, readRun),
      outputs,
      reviewBaselines: {
        get(run) {
          const row = loadReview.get(run)
          return row ? String(row.snapshot) : undefined
        },
        save(run, snapshot) {
          saveReview.run(run, snapshot)
        },
      },
      annotate(session, run, cursor, event) {
        db.exec('BEGIN IMMEDIATE')
        try {
          if (owner.get(run)?.session !== session || feed.cursor(session) !== cursor) {
            db.exec('ROLLBACK')
            return false
          }
          writeTransition.run(run, JSON.stringify(event))
          db.exec('COMMIT')
        } catch (error) {
          db.exec('ROLLBACK')
          throw error
        }
        updates.emit(session)
        return true
      },
      chatAccess: defaultWorkAccess && {
        get(session) {
          const access = readChatAccess.get(session)?.chat_access
          return isChatAccess(access) ? access : undefined
        },
        set(session, access, expected) {
          db.exec('BEGIN IMMEDIATE')
          try {
            if (!updateChatAccess.run(access, session, expected).changes) {
              db.exec('ROLLBACK')
              return false
            }
            if (access !== expected) feed.chatAccess(session, access)
            db.exec('COMMIT')
          } catch (error) {
            db.exec('ROLLBACK')
            throw error
          }
          updates.emit(session)
          return true
        },
      },
      workPermissions: defaultWorkAccess && {
        get(session) {
          const saved = readPermissions.get(session)?.work_permissions
          return typeof saved === 'string' ? (JSON.parse(saved) as WorkPermissions) : undefined
        },
        set(session, permissions, expected) {
          db.exec('BEGIN IMMEDIATE')
          try {
            const saved = readPermissions.get(session)?.work_permissions
            if (!saved || (expected && encodePermissions(expected) !== saved)) {
              db.exec('ROLLBACK')
              return false
            }
            const next = encodePermissions(permissions)
            if (saved !== next) {
              updatePermissions.run(next, session)
              const run = lastRun.get(session)
              if (run) writeTransition.run(run.id, JSON.stringify(permissionsEvent(permissions)))
            }
            db.exec('COMMIT')
          } catch (error) {
            db.exec('ROLLBACK')
            throw error
          }
          updates.emit(session)
          return true
        },
      },
      workspaces: {
        defaultWorkspace,
        ...openWorkspaceOrganization(db, defaultWorkspace.id, register),
        list: () =>
          db
            .prepare(
              `SELECT id, directory, parent_id, display_name FROM workspaces WHERE listed=1 ORDER BY ${workspaceOrder}`,
            )
            .all()
            .map(workspaceFrom),
        get: getWorkspace,
      },
      changes: (id, after) => feed.changes(id, after),
      subscribe(id, callback) {
        updates.on(id, callback)
        return () => {
          updates.off(id, callback)
        }
      },
      list() {
        return db
          .prepare(`
          SELECT s.id, s.mode, s.workspace_id, s.display_title, s.pinned, s.archived, w.origin_session, w.origin_run,
            project.listed,
            b.kind AS branch_kind, b.origin_session AS branch_session, b.origin_run AS branch_run,
            reading.completed,reading.seen,reading.manual,reading.failed,
            coalesce(edited.prompt, point.prompt,
              (SELECT prompt FROM runs WHERE session=s.id AND superseded_by IS NULL
                ORDER BY rowid LIMIT 1)) AS title,
            (SELECT count(*) FROM runs WHERE session=s.id AND superseded_by IS NULL) AS count,
            (SELECT id FROM runs WHERE session=s.id AND superseded_by IS NULL ORDER BY rowid DESC LIMIT 1) AS latest_run,
            (SELECT status FROM runs WHERE session=s.id AND superseded_by IS NULL
              ORDER BY rowid DESC LIMIT 1) AS status,
            (SELECT CASE WHEN b.created_at IS NULL THEN started_at ELSE max(b.created_at,coalesce(started_at,0)) END FROM runs WHERE session=s.id AND superseded_by IS NULL
              ORDER BY rowid DESC LIMIT 1) AS updated_at
          FROM sessions s LEFT JOIN work_tasks w ON w.session=s.id
          LEFT JOIN workspaces project ON project.id=s.workspace_id
          LEFT JOIN session_reads reading ON reading.session=s.id
          LEFT JOIN chat_branches b ON b.session=s.id LEFT JOIN runs point ON point.id=b.origin_run
          LEFT JOIN chat_edits e ON e.session=s.id LEFT JOIN runs edited ON edited.id=e.edited_run
          WHERE EXISTS (SELECT 1 FROM runs WHERE session=s.id)
          ORDER BY s.pinned DESC, (SELECT max(seq) FROM change_log WHERE session=s.id) DESC
        `)
          .all()
          .map((row) => ({
            id: String(row.id),
            mode: row.mode === 'work' ? 'work' : 'chat',
            branch: branchFrom(row),
            work: workSource(row),
            workspaceId: String(row.workspace_id ?? defaultWorkspace.id),
            ...(row.listed === 0 && { ungrouped: true }),
            updatedAt: typeof row.updated_at === 'number' ? row.updated_at : undefined,
            pinned: !!row.pinned,
            archived: !!row.archived,
            title:
              typeof row.display_title === 'string'
                ? row.display_title
                : Array.from(attachmentPromptTitle(String(row.title)))
                    .slice(0, 80)
                    .join(''),
            count: Number(row.count),
            status: row.status as Run['status'],
            attention: reading.summary(row, String(row.latest_run), row.status as Run['status']),
          }))
      },
      create(workspaceId = defaultWorkspace.id, chatAccess = 'ask') {
        const id = crypto.randomUUID()
        let allocated: string | undefined
        db.exec('BEGIN IMMEDIATE')
        try {
          if (managedRoot && workspaceId === defaultWorkspace.id) {
            allocated = createManagedWorkspace(managedRoot, id)
            workspaceId = register(allocated, defaultWorkspace.id).id
          }
          db.prepare('INSERT INTO sessions(id, workspace_id, chat_access) VALUES (?, ?, ?)').run(
            id,
            workspaceId,
            chatAccess,
          )
          if (chatAccess === 'auto') feed.chatAccess(id, chatAccess)
          db.exec('COMMIT')
        } catch (error) {
          db.exec('ROLLBACK')
          discardManagedWorkspace(allocated)
          throw error
        }
        return id
      },
      get(id) {
        db.exec('BEGIN')
        try {
          const session = db
            .prepare(`
            SELECT s.mode, s.workspace_id, s.work_permissions, s.chat_access, s.archived, w.origin_session, w.origin_run, coalesce(s.display_title,edited.prompt,point.prompt) AS title,
              b.kind AS branch_kind, b.origin_session AS branch_session, b.origin_run AS branch_run
            FROM sessions s LEFT JOIN work_tasks w ON w.session=s.id
            LEFT JOIN chat_branches b ON b.session=s.id LEFT JOIN runs point ON point.id=b.origin_run
            LEFT JOIN chat_edits e ON e.session=s.id LEFT JOIN runs edited ON edited.id=e.edited_run
            WHERE s.id=?
          `)
            .get(id)
          if (!session) return
          const rows = db
            .prepare(
              'SELECT id, profile, model, prompt, status FROM runs WHERE session=? AND superseded_by IS NULL ORDER BY rowid',
            )
            .all(id)
          const workspaceId = String(session.workspace_id ?? defaultWorkspace.id)
          return {
            id,
            title: typeof session.title === 'string' ? session.title : undefined,
            archived: !!session.archived,
            mode: session.mode === 'work' ? 'work' : 'chat',
            branch: branchFrom(session),
            work: workSource(session),
            ...(defaultWorkAccess &&
              session.mode === 'chat' &&
              isChatAccess(session.chat_access) && {
                chatAccess: session.chat_access,
              }),
            ...(typeof session.work_permissions === 'string' && {
              workPermissions: JSON.parse(session.work_permissions) as WorkPermissions,
            }),
            workspaceId,
            workspace: getWorkspace(workspaceId),
            cursor: feed.cursor(id),
            queue: queue.list(id),
            runs: rows.map(readRun),
          }
        } finally {
          db.exec('END')
        }
      },
      chatHistoryThrough: (session, run) => chatHistoryThrough.all(session, run).map(readRun),
      getRun(session, run) {
        const row = runById.get(session, run)
        return row && readRun(row)
      },
      goalSessions() {
        return db
          .prepare(
            "SELECT DISTINCT r.session FROM events e JOIN runs r ON r.id=e.run WHERE json_extract(e.data,'$.kind')='work-goal'",
          )
          .all()
          .map((row) => String(row.session))
      },
      begin(session, profile, prompt, workStart, expectedCursor, queued, model) {
        const id = crypto.randomUUID()
        db.exec('BEGIN IMMEDIATE')
        try {
          if (expectedCursor !== undefined && expectedCursor !== feed.cursor(session))
            throw new SessionBusy({ code: 'WORK_GOAL_STALE' })
          if (lastRun.get(session)?.status === 'paused')
            throw new SessionBusy({ code: 'WORK_PAUSED_PENDING' })
          queue.claim(session, queued, id)
          const result = insertRun.run(
            id,
            session,
            profile,
            prompt,
            process.pid,
            Date.now(),
            workStart?.model ?? model ?? null,
          )
          if (!result.changes) throw new SessionBusy({ code: 'SESSION_BUSY' })
          if (workStart) writeTransition.run(id, JSON.stringify(workStart))
          db.exec('COMMIT')
        } catch (error) {
          db.exec('ROLLBACK')
          throw error
        }
        updates.emit(session)
        return id
      },
      beginChatEdit(session, run, editId, cursor, profile, prompt, model) {
        db.exec('BEGIN IMMEDIATE')
        try {
          const existing = existingEdit.get(editId)
          if (existing) {
            if (existing.source_run !== run || existing.session !== session || existing.prompt !== prompt)
              throw new SessionBusy({ code: 'CHAT_EDIT_ID_IN_USE' })
            db.exec('COMMIT')
            return false
          }
          if (feed.cursor(session) !== cursor) throw new SessionBusy({ code: 'CHAT_EDIT_STALE' })
          const source = editSource.get(run, session)
          if (!source || source.status === 'running')
            throw new SessionBusy({ code: 'CHAT_EDIT_SOURCE_INVALID' })
          if (lastRun.get(session)?.status === 'running') throw new SessionBusy({ code: 'SESSION_BUSY' })
          queue.claim(session, undefined, editId)
          const result = insertRun.run(
            editId,
            session,
            profile,
            prompt,
            process.pid,
            Date.now(),
            model ?? null,
          )
          if (!result.changes) throw new SessionBusy({ code: 'SESSION_BUSY' })
          supersedeTurns.run(editId, session, Number(source.position), editId)
          db.exec('COMMIT')
        } catch (error) {
          db.exec('ROLLBACK')
          throw error
        }
        updates.emit(session)
        return true
      },
      beginWork(session, prompt, source, workspaceId = defaultWorkspace.id, workStart, permissions, goal) {
        let allocated: string | undefined
        const policy =
          permissions ?? (defaultWorkAccess && { access: defaultWorkAccess(), writableDirectories: [] })
        db.exec('BEGIN IMMEDIATE')
        try {
          const inserted = db
            .prepare(
              "INSERT INTO sessions(id, mode, workspace_id, work_permissions) VALUES (?, 'work', ?, ?) ON CONFLICT(id) DO NOTHING",
            )
            .run(session, workspaceId, policy ? encodePermissions(policy) : null)
          if (!inserted.changes) {
            db.exec('COMMIT')
            return
          }
          if (managedRoot && !source && workspaceId === defaultWorkspace.id) {
            allocated = createManagedWorkspace(managedRoot, session)
            const workspace = register(allocated, defaultWorkspace.id)
            db.prepare('UPDATE sessions SET workspace_id=? WHERE id=?').run(workspace.id, session)
          }
          const id = crypto.randomUUID()
          if (source)
            db.prepare('INSERT INTO work_tasks VALUES (?, ?, ?)').run(session, source.sessionId, source.runId)
          insertRun.run(id, session, 'model', prompt, process.pid, Date.now(), workStart?.model ?? null)
          if (workStart) writeTransition.run(id, JSON.stringify(workStart))
          if (policy) writeTransition.run(id, JSON.stringify(permissionsEvent(policy)))
          if (goal) writeTransition.run(id, JSON.stringify({ kind: 'work-goal', text: '', goal }))
          db.exec('COMMIT')
          return id
        } catch (error) {
          db.exec('ROLLBACK')
          discardManagedWorkspace(allocated)
          throw error
        }
      },
      transitionWork(session, run, cursor, kind, automatic) {
        let changed = false
        db.exec('BEGIN IMMEDIATE')
        try {
          const latest = lastRun.get(session)
          if (latest?.id === run && latest.status === 'paused' && feed.cursor(session) === cursor) {
            const event =
              kind === 'resumed'
                ? runNotice(kind, { code: 'WORK_RESUMED' })
                : runNotice(kind, { code: 'RUN_CANCELLED' })
            claimPaused.run(kind === 'resumed' ? 'running' : kind, process.pid, run)
            writeTransition.run(run, JSON.stringify(automatic ? { ...event, automatic: true } : event))
            changed = true
          }
          db.exec('COMMIT')
        } catch (error) {
          db.exec('ROLLBACK')
          throw error
        }
        if (changed) updates.emit(session)
        return changed
      },
      append,
    }
    ctx.provide('sessions', store)
  },
}
