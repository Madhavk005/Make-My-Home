export function hasVerifiedEmail(user: {
  email?: string | null;
  emailVerified?: boolean | null;
} | null | undefined): boolean {
  return Boolean(user?.emailVerified && user.email?.trim());
}


export function isReservedAdminEmail(
  email: string | null | undefined,
  adminEmails: string[],
  mainAdminEmail?: string | null,
): boolean {
  const candidate = email?.trim().toLowerCase();
  if (!candidate) return false;
  return [...adminEmails, mainAdminEmail ?? ""].some(
    (reserved) => reserved.trim().toLowerCase() === candidate,
  );
}

export function shouldRequireEmailVerification(input: {
  isProduction: boolean;
  emailDeliveryConfigured: boolean;
}): boolean {
  return input.isProduction || input.emailDeliveryConfigured;
}