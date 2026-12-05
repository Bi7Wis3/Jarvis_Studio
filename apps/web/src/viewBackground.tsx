// What is behind the model in a 3D view (Options > Lighting > Background): one colour, two colours running top to
// bottom or from the middle to the corners, or a picture. It stays put as the view turns.

import { useEffect, useMemo, useState } from 'react';
import { useThree } from '@react-three/fiber';
import { CanvasTexture, SRGBColorSpace, type Texture } from 'three';
import { MAX_BACKDROP_IMAGE, type Backdrop, type DisplaySettings } from '@jarvis/core/settings';

/** The part of a picture a view shows when the picture covers it: how much of each side, and where that starts (0 to 1). */
export function coverWindow(viewAspect: number, pictureAspect: number): { repeat: [number, number]; offset: [number, number] } {
    if (!(viewAspect > 0) || !(pictureAspect > 0)) {
        return { repeat: [1, 1], offset: [0, 0] };
    }
    if (viewAspect > pictureAspect) {
        const y = pictureAspect / viewAspect;
        return { repeat: [1, y], offset: [0, (1 - y) / 2] };
    }
    const x = viewAspect / pictureAspect;
    return { repeat: [x, 1], offset: [(1 - x) / 2, 0] };
}

/** A picture's size brought down to fit in `longest` pixels a side, in whole pixels; never made larger. */
export function fittedSize(width: number, height: number, longest: number): [number, number] {
    const scale = Math.min(1, longest / Math.max(width, height));
    return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
}

const GRADIENT_PIXELS = 512;

function gradientTexture(kind: 'gradient' | 'radial', from: string, to: string): Texture | null {
    const canvas = document.createElement('canvas');
    canvas.width = kind === 'radial' ? GRADIENT_PIXELS : 4;
    canvas.height = GRADIENT_PIXELS;
    const context = canvas.getContext('2d');
    if (!context) {
        return null;
    }
    const half = GRADIENT_PIXELS / 2;
    // The radial one reaches the corners, so the second colour is what the view's corners show.
    const gradient = kind === 'radial'
        ? context.createRadialGradient(half, half, 0, half, half, half * Math.SQRT2)
        : context.createLinearGradient(0, 0, 0, GRADIENT_PIXELS);
    gradient.addColorStop(0, from);
    gradient.addColorStop(1, to);
    context.fillStyle = gradient;
    context.fillRect(0, 0, canvas.width, canvas.height);
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    return texture;
}

function useGradient(backdrop: Backdrop): Texture | null {
    const { kind } = backdrop;
    const from = kind === 'radial' ? backdrop.centre : backdrop.top;
    const to = kind === 'radial' ? backdrop.edge : backdrop.bottom;
    const texture = useMemo(() => (kind === 'gradient' || kind === 'radial' ? gradientTexture(kind, from, to) : null), [kind, from, to]);
    useEffect(() => () => texture?.dispose(), [texture]);
    return texture;
}

/** The picture as a texture once it has loaded; null before that, without one, or when it cannot be read. */
function usePicture(image: string): Texture | null {
    const [texture, setTexture] = useState<Texture | null>(null);
    useEffect(() => {
        if (!image) {
            setTexture(null);
            return undefined;
        }
        let made: Texture | null = null;
        let gone = false;
        const element = new Image();
        element.onload = () => {
            if (gone) {
                return;
            }
            made = new CanvasTexture(element);
            made.colorSpace = SRGBColorSpace;
            setTexture(made);
        };
        element.onerror = () => setTexture(null);
        element.src = image;
        return () => {
            gone = true;
            made?.dispose();
        };
    }, [image]);
    return texture;
}

/** The background of the canvas it is in. */
export function ViewBackground({ display }: { display: Pick<DisplaySettings, 'background' | 'backdrop'> }) {
    const { background, backdrop } = display;
    const gradient = useGradient(backdrop);
    const picture = usePicture(backdrop.kind === 'image' ? backdrop.image : '');
    const size = useThree((s) => s.size);
    const invalidate = useThree((s) => s.invalidate);
    const texture = backdrop.kind === 'image' ? picture : gradient;
    useEffect(() => {
        if (picture) {
            const source = picture.image as { width: number; height: number };
            const { repeat, offset } = backdrop.imageFit === 'fill'
                ? coverWindow(size.width / size.height, source.width / source.height)
                : coverWindow(1, 1);
            picture.repeat.set(...repeat);
            picture.offset.set(...offset);
        }
        invalidate();
    }, [picture, backdrop.imageFit, size.width, size.height, texture, background, invalidate]);
    return texture
        ? <primitive key={texture.uuid} attach="background" object={texture} />
        : <color key="plain" attach="background" args={[background]} />;
}

function loaded(url: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
        const element = new Image();
        element.onload = () => resolve(element);
        element.onerror = () => reject(new Error('That file is not a picture this browser can read.'));
        element.src = url;
    });
}

/**
 * A picture file as the settings keep it: a JPEG data URL no longer than they take, brought down in size and then in
 * quality until it fits. Throws with a sentence for the page when the file is not a picture.
 */
export async function backdropPicture(file: Blob): Promise<string> {
    const url = URL.createObjectURL(file);
    try {
        const element = await loaded(url);
        for (const longest of [2560, 1920, 1440, 1024, 720]) {
            const [width, height] = fittedSize(element.naturalWidth, element.naturalHeight, longest);
            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            canvas.getContext('2d')?.drawImage(element, 0, 0, width, height);
            for (const quality of [0.9, 0.8, 0.65]) {
                const data = canvas.toDataURL('image/jpeg', quality);
                if (data.startsWith('data:image/jpeg') && data.length <= MAX_BACKDROP_IMAGE) {
                    return data;
                }
            }
        }
        throw new Error('That picture could not be made small enough to keep.');
    } finally {
        URL.revokeObjectURL(url);
    }
}
