export function hasVerifiedEmail(user: {
  email?: string | null;
  emailVerified?: boolean | null;
} | null | undefined): boolean {
  return Boolean(user?.emailVerified && user.email?.trim());
}