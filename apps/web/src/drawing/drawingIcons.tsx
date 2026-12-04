// Drawing workspace icons (24-unit grid, drawn with the toolbar's stroke), registered in icons.tsx.

import type { ReactNode } from 'react';

export const DRAWING_ICONS: Record<string, ReactNode> = {
    'dw-new': (
        <>
            <path d="M6 3h8l4 4v14H6z" />
            <path d="M14 3v4h4" />
            <path d="M9 13h6M12 10v6" />
        </>
    ),
    'dw-standard3': (
        <>
            <rect x="3.5" y="12.5" width="8" height="8" />
            <rect x="3.5" y="3.5" width="8" height="5" />
            <rect x="14.5" y="12.5" width="5" height="8" />
        </>
    ),
    'dw-model': (
        <>
            <rect x="3" y="3" width="18" height="18" rx="1.5" opacity="0.45" />
            <path d="M12 6.5l5 2.8v5.4L12 17.5l-5-2.8V9.3z" />
            <path d="M7 9.3l5 2.8 5-2.8M12 12.1v5.4" />
        </>
    ),
    'dw-projected': (
        <>
            <rect x="3.5" y="8" width="8" height="8" />
            <rect x="15.5" y="8" width="5" height="8" strokeDasharray="2 1.5" />
            <path d="M12.5 12h2.5M13.5 10.5l1.5 1.5-1.5 1.5" />
        </>
    ),
    'dw-section': (
        <>
            <path d="M3 12h18" strokeDasharray="5 1.5 1.5 1.5" />
            <path d="M5 12v-4M19 12v-4" />
            <path d="M3.5 9.5L5 8l1.5 1.5M17.5 9.5L19 8l1.5 1.5" />
            <rect x="6" y="14" width="12" height="6" opacity="0.6" />
            <path d="M8 20l4-6M12 20l4-6" opacity="0.6" />
        </>
    ),
    'dw-detail': (
        <>
            <circle cx="8" cy="9" r="4.5" />
            <circle cx="16.5" cy="15.5" r="5" />
            <path d="M11.3 12l1.9 1.6" />
            <path d="M14 17.5l2-3.5 2.5 2" />
        </>
    ),
    'dw-dimension': (
        <>
            <path d="M4 8v10M20 8v10" />
            <path d="M4 13h16" />
            <path d="M6.5 11L4 13l2.5 2M17.5 11L20 13l-2.5 2" />
            <path d="M10 9.5h4" />
        </>
    ),
    'dw-note': (
        <>
            <path d="M4 5h11M4 9h14M4 13h9" />
            <path d="M13 17l5-5" />
            <path d="M18 12l-0.5 2.8-2.3-0.4" />
            <path d="M4 17h6" />
        </>
    ),
    'dw-centermark': (
        <>
            <circle cx="12" cy="12" r="5.5" />
            <path d="M12 2.5v4M12 9.5v5M12 17.5v4M2.5 12h4M9.5 12h5M17.5 12h4" />
        </>
    ),
    'dw-centerline': (
        <>
            <path d="M4 6h16M4 18h16" />
            <path d="M2.5 12h5M9.5 12h2M13.5 12h2M17.5 12h4" />
        </>
    ),
    'dw-gtol': (
        <>
            <rect x="2.5" y="8" width="19" height="8" />
            <path d="M9 8v8M16 8v8" />
            <circle cx="5.75" cy="12" r="1.8" />
            <path d="M3.9 12h3.7M5.75 10.1v3.8" />
            <path d="M11 13.5h3" />
        </>
    ),
    'dw-datum': (
        <>
            <rect x="8" y="3" width="8" height="7" />
            <path d="M12 10v6" />
            <path d="M8.5 20l3.5-4 3.5 4z" fill="currentColor" />
            <path d="M4 20.5h16" opacity="0.5" />
        </>
    ),
    'dw-finish': (
        <>
            <path d="M5 13l3 6 7.5-14H21" />
            <path d="M3 21h10" opacity="0.5" />
        </>
    ),
    'dw-sheet': (
        <>
            <rect x="3" y="4" width="18" height="16" rx="1" />
            <rect x="12" y="14" width="9" height="6" />
            <path d="M12 17h9M16 14v6" opacity="0.6" />
        </>
    ),
    'dw-addsheet': (
        <>
            <rect x="3" y="6" width="14" height="13" rx="1" />
            <path d="M19 3v6M16 6h6" />
        </>
    ),
    'dw-pdf': (
        <>
            <path d="M6 3h8l4 4v14H6z" />
            <path d="M14 3v4h4" />
            <path d="M8.5 17v-4h1.6a1.2 1.2 0 010 2.4H8.5M12.5 13v4h1a2 2 0 000-4z" />
        </>
    ),
    'dw-dxf': (
        <>
            <path d="M6 3h8l4 4v14H6z" />
            <path d="M14 3v4h4" />
            <path d="M8.5 16.5l3-3.5M8.5 13l3 3.5M13 17l3-4.5" />
        </>
    ),
    'dw-svg': (
        <>
            <path d="M6 3h8l4 4v14H6z" />
            <path d="M14 3v4h4" />
            <path d="M8.5 16.5c1.5-4 5.5-4 7 0" />
            <circle cx="8.5" cy="16.5" r="0.8" />
            <circle cx="15.5" cy="16.5" r="0.8" />
        </>
    ),
};
