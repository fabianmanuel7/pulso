import { suggestPlateMode } from '@/domain/plates';
import { settings } from '@/state/store';
import type { Exercise } from '@/domain/types';

export function loadCaption(ex: Exercise): string {
  switch (suggestPlateMode(ex, { saved: settings.value.plateModes[ex.id] })) {
    case 'db1':
      return '1 mancuerna';
    case 'db2':
      return 'por mano';
    case 'bar':
      return 'en barra';
    default:
      return '';
  }
}
