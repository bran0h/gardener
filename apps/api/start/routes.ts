/*
|--------------------------------------------------------------------------
| Routes file
|--------------------------------------------------------------------------
|
| The routes file is used for defining the HTTP routes.
|
*/

import { middleware } from '#start/kernel'
import router from '@adonisjs/core/services/router'
import { stat } from 'node:fs/promises'
import { controllers } from '#generated/controllers'

/**
 * Liveness plus two heartbeats the outside monitor checks: the reminder job's
 * last run (in this process) and the last good backup (a file the nightly
 * backup on the host touches, mounted read-only at /run/heartbeats).
 */
router
  .get('/health', async () => {
    const { ReminderService } = await import('#services/reminder_service')
    const backup = await stat('/run/heartbeats/backup-ok').catch(() => null)
    return {
      ok: true,
      remindersLastRunAt: ReminderService.lastRunAt?.toISOString() ?? null,
      backupLastOkAt: backup?.mtime.toISOString() ?? null,
    }
  })
  .as('health')

router
  .group(() => {
    router.get('key', [controllers.Pushes, 'key']).as('key')
    router.post('test', [controllers.Pushes, 'test']).as('test').use(middleware.supabaseAuth())
  })
  .prefix('/push')
  .as('push')

router
  .post('/chats/:id/messages', [controllers.Chats, 'message'])
  .as('chats.message')
  .use(middleware.supabaseAuth())

router
  .group(() => {
    router.get('usage', [controllers.Ai, 'usage']).as('usage')
    router.post('identify', [controllers.Ai, 'identify']).as('identify')
  })
  .prefix('/ai')
  .as('ai')
  .use(middleware.supabaseAuth())

router
  .group(() => {
    router.get('overview', [controllers.Admin, 'overview']).as('overview')
    router.patch('homes/:id', [controllers.Admin, 'renameHome']).as('homes.rename')
    router.delete('homes/:id', [controllers.Admin, 'deleteHome']).as('homes.delete')
    router.patch('homes/:id/members/:userId', [controllers.Admin, 'setRole']).as('members.role')
    router
      .delete('homes/:id/members/:userId', [controllers.Admin, 'removeMember'])
      .as('members.remove')
    router.put('limits/:userId', [controllers.Admin, 'setLimit']).as('limits.set')
    router.post('invites', [controllers.Admin, 'createInvite']).as('invites.create')
    router.delete('invites/:id', [controllers.Admin, 'deleteInvite']).as('invites.delete')
  })
  .prefix('/admin')
  .as('admin')
  .use([middleware.supabaseAuth(), middleware.admin()])
