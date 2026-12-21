export function isVerifiedEnquiryOwner(
  enquiry: { userId: string | null; customerEmail: string | null },
  user: { id: string; email: string; emailVerified: boolean },
): boolean {
  if (!user.emailVerified) return false;
  if (enquiry.userId) return enquiry.userId === user.id;
  return Boolean(
    enquiry.customerEmail && enquiry.customerEmail.toLowerCase() === user.email.toLowerCase(),
  );
}