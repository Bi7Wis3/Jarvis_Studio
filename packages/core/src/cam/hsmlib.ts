// Reads .hsmlib tool libraries.

import { parseXml, type XmlNode } from './xml';
import type { CamTool, HolderSection, LibraryHolder, Params, ToolHolder, ToolUnit } from './tools';

// Kept as text even when they look like numbers.
const TEXT_KEYS = new Set(['shape', 'style', 'hand', 'clamping', 'tolerance', 'cross-section', 'feed-mode', 'compensation']);

function params(node: XmlNode | undefined): Params {
    const out: Params = {};
    for (const [key, raw] of Object.entries(node?.attrs ?? {})) {
        if (TEXT_KEYS.has(key)) {
            out[key] = raw;
        } else if (raw === 'yes' || raw === 'no') {
            out[key] = raw === 'yes';
        } else if (key === 'manual-tool-change' || key === 'break-control') {
            out[key] = raw === '1';
        } else {
            out[key] = raw.trim() !== '' && Number.isFinite(Number(raw)) ? Number(raw) : raw;
        }
    }
    return out;
}

const child = (node: XmlNode, tag: string): XmlNode | undefined => node.children.find((c) => c.tag === tag);
const childText = (node: XmlNode, tag: string): string => child(node, tag)?.text.trim() ?? '';
const unitOf = (node: XmlNode): ToolUnit => node.attrs.unit === 'inches' ? 'inches' : 'millimeters';
const idOf = (node: XmlNode, fallback: () => string): string => node.attrs.guid?.replace(/[{}]/g, '') || fallback();

const sections = (node: XmlNode): HolderSection[] => node.children.filter((c) => c.tag === 'section')
    .map((s) => ({ diameter: Number(s.attrs.diameter) || 0, length: Number(s.attrs.length) || 0 }));

function toolHolder(node: XmlNode): ToolHolder {
    return {
        description: node.attrs.description ?? '',
        vendor: node.attrs.vendor,
        productId: node.attrs['product-id'],
        comment: node.attrs.comment,
        sections: sections(node),
    };
}

export interface ReadLibrary {
    tools: CamTool[];
    holders: LibraryHolder[];
}

/** `newId` makes ids for entries the file gives none. */
export function readHsmlib(source: string, newId: () => string): ReadLibrary {
    const root = parseXml(source);
    if (root.tag !== 'tool-library' && root.tag !== 'tool-table') {
        throw new Error('This is not a tool library file (.hsmlib)');
    }
    const tools: CamTool[] = [];
    const holders: LibraryHolder[] = [];
    for (const node of root.children) {
        if (node.tag === 'tool' && node.attrs.type) {
            const holder = child(node, 'holder');
            tools.push({
                id: idOf(node, newId),
                type: node.attrs.type,
                unit: unitOf(node),
                description: childText(node, 'description'),
                comment: childText(node, 'comment'),
                vendor: childText(node, 'manufacturer'),
                productId: childText(node, 'product-id'),
                material: child(node, 'material')?.attrs.name ?? '',
                coolant: child(node, 'coolant')?.attrs.mode ?? '',
                nc: params(child(node, 'nc')),
                body: params(child(node, 'body')),
                holder: holder ? toolHolder(holder) : null,
                insert: params(child(node, 'insert')),
                turningHolder: params(child(node, 'turning-holder')),
                turningSetup: params(child(node, 'turning-setup')),
                motion: params(child(node, 'motion')),
            });
        } else if (node.tag === 'holder') {
            const inner = child(node, 'holder') ?? node;
            holders.push({
                ...toolHolder(inner),
                id: idOf(node, newId),
                unit: unitOf(node),
                description: childText(node, 'description') || inner.attrs.description || '',
            });
        }
    }
    return { tools, holders };
}
