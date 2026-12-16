import { redirect } from "next/navigation";
import { requireAdminPermission } from "@/lib/admin-auth";

/**
 * Kept as a redirect for old bookmarks. Catalogue and website content are
 * managed in Sanity Studio, not in a separate custom admin screen.
 */
export default async function AdminCmsPage() {
  await requireAdminPermission("cms:write");
  redirect("/studio");
}
