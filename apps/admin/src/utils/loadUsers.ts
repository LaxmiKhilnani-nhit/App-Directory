import type { AdminUser, UserPage } from "@app-directory/types";
import { adminApi, type UserQuery } from "../api/admin";

/** The users endpoint clamps `limit` to 500, so "every account" is a loop of GETs. */
export const USERS_PAGE_SIZE = 500;

/**
 * Read every account that matches the filters, one page at a time, so client-side filters
 * (the department dropdown) are not limited to the first 500 people.
 */
export async function loadAllUsers(filters: UserQuery = {}): Promise<UserPage> {
  const users: AdminUser[] = [];
  let total = 0;
  let offset = 0;

  for (;;) {
    const page = await adminApi.users({ ...filters, limit: USERS_PAGE_SIZE, offset });
    total = page.total;
    users.push(...page.users);
    offset += page.users.length;
    // An empty page means there is nothing left to read; `offset >= total` is the normal
    // exit once every match has been fetched.
    if (page.users.length === 0 || offset >= total) break;
  }

  return { users, total };
}
