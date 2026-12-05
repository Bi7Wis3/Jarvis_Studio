// Simulation in the left panel: its form in place of the jobs, fed with the part's mesh for the comparison.

import { useEffect } from 'react';
import type { Part } from '@jarvis/core';
import { useKernelMesh } from '../meshes';
import { SimPanel } from './SimPanel';
import { closeSimulation, setSimulationModel } from './simState';

export function SimSide({ part }: { part: Part }) {
    const mesh = useKernelMesh(part.id);
    useEffect(() => {
        const position = mesh?.surface.attributes.position;
        setSimulationModel(position ? { positions: position.array as ArrayLike<number>, indices: mesh!.surface.index?.array ?? null } : null);
    }, [mesh]);
    // Leaving CAM or the part ends the simulation.
    useEffect(() => () => closeSimulation(), []);
    return <SimPanel />;
}
