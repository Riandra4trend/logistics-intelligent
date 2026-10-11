import { useAuth } from './AuthProvider';
import { canRead, canWrite, type Area } from './permissions';

/** const { can, canEdit } = usePermissions(); can('planning'); canEdit('orders') */
export function usePermissions() {
  const { user } = useAuth();
  const role = user?.role ?? null;
  return {
    role,
    can: (area: Area) => canRead(role, area),
    canEdit: (area: Area) => canWrite(role, area),
  };
}
