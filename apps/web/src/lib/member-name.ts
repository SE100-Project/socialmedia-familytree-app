import type { Translate } from './i18n/server-messages';

export const ANONYMOUS_MEMBER_NAME = 'Khuyết danh';

export function displayMemberName(t: Translate, name: string): string {
  return name === ANONYMOUS_MEMBER_NAME ? t(name) : name;
}
