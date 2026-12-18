import type { RefObject } from 'react';
import type { LinkResponse } from '@/contracts/links';

export interface LinkRegistrationOptions {
  initialCategoryId?: string;
  initialUrl?: string;
  initialTitle?: string;
  recommendationReason?: string;
  returnToLinks?: boolean;
  onClose?: () => void;
  onRegistered?: (destination: string, link: LinkResponse) => void;
  returnFocus?: RefObject<HTMLElement | null>;
}
