// A small reader for the XML of tool libraries: elements, attributes and text. No DTDs or namespaces.

export interface XmlNode {
    tag: string;
    attrs: Record<string, string>;
    children: XmlNode[];
    text: string;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

const decode = (s: string): string => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, e: string) => {
    if (e[0] !== '#') {
        return ENTITIES[e] ?? all;
    }
    const code = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return code <= 0x10ffff ? String.fromCodePoint(code) : all;
});

const TOKEN = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<!DOCTYPE[^>]*>|<\/([^\s>]+)\s*>|<([^\s/>!?]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)|(<)/g;
const ATTR = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/** The root element. Throws on text that is not well-formed enough to trust. */
export function parseXml(source: string): XmlNode {
    const top: XmlNode = { tag: '', attrs: {}, children: [], text: '' };
    const open = [top];
    for (const m of source.replace(/^﻿/, '').matchAll(TOKEN)) {
        const [, cdata, closing, tag, attrs, selfClosing, text, stray] = m;
        const parent = open[open.length - 1];
        if (stray) {
            throw new Error('Not a readable XML file');
        } else if (tag) {
            const node: XmlNode = { tag: tag.replace(/^.*:/, ''), attrs: {}, children: [], text: '' };
            for (const a of attrs.matchAll(ATTR)) {
                node.attrs[a[1]] = decode(a[2] ?? a[3]);
            }
            parent.children.push(node);
            if (!selfClosing) {
                open.push(node);
            }
        } else if (closing) {
            if (open.length === 1 || parent.tag !== closing.replace(/^.*:/, '')) {
                throw new Error('Not a readable XML file: tags do not match');
            }
            open.pop();
        } else if (text !== undefined || cdata !== undefined) {
            parent.text += cdata ?? decode(text);
        }
    }
    if (open.length !== 1 || top.children.length !== 1) {
        throw new Error('Not a readable XML file: it ends early or has no single root');
    }
    return top.children[0];
}
