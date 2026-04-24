export const buildPermissionTokens = (permission: {
  description?: string | null;
  resource?: string | null;
  action?: string | null;
  subject?: string | null;
}) => {
  const tokens: string[] = [];

  if (permission.description) {
    tokens.push(permission.description);
  }

  if (permission.resource && permission.action) {
    if (permission.subject) {
      tokens.push(`${permission.resource}:${permission.action}:${permission.subject}`);
    } else {
      tokens.push(`${permission.resource}:${permission.action}`);
    }
  }

  return tokens;
};
