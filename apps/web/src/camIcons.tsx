// Icons of CAM mode, on the 24-unit grid of icons.tsx.

import type { ReactNode } from 'react';

export const CAM_ICONS: Record<string, ReactNode> = {
    // A wrench: an open jaw at the top right, the handle running down to the left.
    toolLibrary: <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94z" />,
    camJob: <><path d="M4 8l8-4 8 4v9l-8 4-8-4z" /><path d="M4 8l8 4 8-4M12 12v9" /></>,
    camFolder: <><path d="M3 6h6l2 2h10v11H3z" /></>,
    camPattern: <><path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z" /></>,
    camGenerate: <><path d="M4 18c0-8 16-4 16-12" /><path d="M15 6h5v5" /><circle cx="4" cy="19" r="1.5" /></>,
    camSimulate: <><path d="M6 4l13 8-13 8z" /></>,
    camStock: <><path d="M4 10h16v10H4z" /><path d="M9 3h6v7H9z" /></>,
    camPost: <><path d="M5 3h10l4 4v14H5z" /><path d="M8 12h8M8 16h6" /></>,
    camSheet: <><path d="M5 3h14v18H5z" /><path d="M8 8h8M8 12h8M8 16h8" /></>,
    camTasks: <><path d="M4 6l2 2 3-4M4 15l2 2 3-4M12 7h8M12 16h8" /></>,
    camDrill: <><path d="M9 3h6v12l-3 5-3-5z" /><path d="M9 7l6 3M9 11l6 3" /></>,
    camFace: <><path d="M3 18h18" /><path d="M5 6h13v4H5v4h13" /></>,
    camPocket: <><path d="M4 4h16v16H4z" /><path d="M8 8h8v8H8z" /></>,
    cam3d: <><path d="M3 18c3-12 6-12 9-5s6 5 9-5" /><path d="M3 21h18" /></>,
    camMulti: <><path d="M7 3l6 2-4 12-4 2v-5z" /><path d="M13 14a7 7 0 0 0 6-3" /></>,
    camTurn: <><path d="M3 8h9v8H3zM12 10h5v4h-5z" /><path d="M18 18l3-5h-6z" /></>,
};
