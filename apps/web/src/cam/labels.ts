// What the library window calls things.

import { isTurning, num, type CamTool, type ToolUnit } from '@jarvis/core/cam';

export const TYPE_NAMES: Record<string, string> = {
    'flat end mill': 'Flat mill', 'ball end mill': 'Ball mill', 'bull nose end mill': 'Bull-nose mill', 'chamfer mill': 'Chamfer mill',
    'face mill': 'Face mill', 'radius mill': 'Radius mill', drill: 'Drill', 'center drill': 'Center drill', 'spot drill': 'Spot drill',
    'counter sink': 'Countersink', 'tap right hand': 'Tap, right hand', 'tap left hand': 'Tap, left hand', 'thread mill': 'Thread mill', probe: 'Probe',
    'turning general': 'General turning', 'turning boring': 'Boring', 'turning grooving': 'Grooving', 'turning threading': 'Threading',
};

export const typeName = (type: string): string => TYPE_NAMES[type] ?? type;
export const unitShort = (unit: ToolUnit): string => unit === 'inches' ? 'in' : 'mm';

export function toolName(t: CamTool): string {
    const size = isTurning(t.type) ? '' : ` - Ø${num(t.body, 'diameter')} ${unitShort(t.unit)}`;
    return `#${num(t.nc, 'number')}${size} ${t.description || typeName(t.type).toLowerCase()}`;
}
