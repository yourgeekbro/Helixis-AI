import { PERMISSIONS, type Permission } from "./identity-model";

const permissionSet = new Set<string>(PERMISSIONS);
export const CUSTOM_ROLE_FORBIDDEN_PERMISSIONS = new Set<Permission>(["platform.operations.manage"]);

export function validateCustomRoleInput(value: {
  name: unknown; permissions: unknown;
}): value is { name: string; permissions: Permission[] } {
  return typeof value.name === "string" &&
    value.name.trim().length >= 2 && value.name.trim().length <= 120 &&
    Array.isArray(value.permissions) &&
    value.permissions.length > 0 &&
    value.permissions.length <= PERMISSIONS.length - 1 &&
    value.permissions.every((permission) =>
      typeof permission === "string" && permissionSet.has(permission) &&
      !CUSTOM_ROLE_FORBIDDEN_PERMISSIONS.has(permission as Permission)) &&
    new Set(value.permissions).size === value.permissions.length;
}

export function canDelegatePermissions(
  actorPermissions: ReadonlySet<string>,
  requestedPermissions: readonly string[],
): boolean {
  return requestedPermissions.every((permission) =>
    permission !== "platform.operations.manage" && actorPermissions.has(permission));
}
