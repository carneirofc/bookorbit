import { computed, type ComputedRef } from 'vue'
import { permissionsBeyond, type Permission } from '@bookorbit/types'
import { usePermissions } from '@/features/auth/composables/usePermissions'
import { grantingPermissions } from '../lib/permission-presets'

/** What the signed-in manager may hand out. The server holds everybody but an administrator to the same rule. */
export function useGrantLimits() {
  const { isSuperuser, userPermissions } = usePermissions()

  function beyondViewer(names: readonly string[]): Permission[] {
    const permissions = userPermissions.value as Permission[]
    return permissionsBeyond({ isSuperuser: isSuperuser.value, permissions }, names as Permission[])
  }

  function lockedExcept(kept: () => readonly string[] | null | undefined): ComputedRef<ReadonlySet<string>> {
    return computed(() => {
      const held = new Set(kept() ?? [])
      return new Set(grantingPermissions().filter((name) => !held.has(name) && beyondViewer([name]).some((missing) => !held.has(missing))))
    })
  }

  return { beyondViewer, lockedExcept }
}
