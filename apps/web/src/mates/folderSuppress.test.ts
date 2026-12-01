import { describe, expect, it } from 'vitest';
import type { Mate } from '@jarvis/core/mates';
import { folderSuppressEntries } from './MatesTree';

const mate = (id: string, suppressed?: boolean) => ({ id, suppressed }) as Mate;
const labels = (held: Mate[]) => folderSuppressEntries(held).map((e) => (typeof e === 'object' && 'label' in e ? e.label : ''));

describe('mate folder menu', () => {
    it('offers what applies to the folder', () => {
        expect(labels([mate('a'), mate('b')])).toEqual(['Suppress folder']);
        expect(labels([mate('a', true), mate('b')])).toEqual(['Suppress folder', 'Unsuppress folder']);
        expect(labels([mate('a', true)])).toEqual(['Unsuppress folder']);
        expect(folderSuppressEntries([])).toMatchObject([{ label: 'Suppress folder', disabled: true }]);
    });
});
