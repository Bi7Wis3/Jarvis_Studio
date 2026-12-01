import { vi } from 'vitest';

// A new store in a test starts from the small test project, not the example a fresh install opens.
vi.mock('./seed.js', async () => ({ starterProject: (await import('./testProject.js')).testProject }));
