export const MIN_PASSWORD_LENGTH = 10;

export function validatePassword(password: string): string | null {
  const p = password ?? "";
  if (p.length < MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters`;
  }
  if (!/[A-Za-z]/.test(p) || !/[0-9]/.test(p)) {
    return "Password must include at least one letter and one number";
  }
  return null;
}
