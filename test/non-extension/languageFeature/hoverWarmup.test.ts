import { getHoverWarmupPositions, hasNativeHoverContent } from '../../../src/languageFeature/hoverWarmup';

describe('getHoverWarmupPositions', () => {
    test('skips blank Python headers and comments, probing identifiers rather than keywords', () => {
        const positions = getHoverWarmupPositions(['', '# module', 'import os', 'def run():', '    return os.getcwd()'], { line: 0, character: 0 });
        expect(positions[0]).toEqual({ line: 2, character: 7 });
        expect(positions).toContainEqual({ line: 3, character: 4 });
        expect(positions).toContainEqual({ line: 4, character: 14 });
        expect(positions).not.toContainEqual({ line: 2, character: 0 });
        expect(positions).not.toContainEqual({ line: 4, character: 4 });
    });

    test('prioritizes identifiers near the current cursor without duplicates', () => {
        const positions = getHoverWarmupPositions(['import os', 'os.getcwd()'], { line: 1, character: 4 });
        expect(positions[0]).toEqual({ line: 1, character: 3 });
        expect(new Set(positions.map(p => `${p.line}:${p.character}`)).size).toBe(positions.length);
    });

    test('limits background probe candidates', () => {
        const positions = getHoverWarmupPositions(Array.from({ length: 200 }, () => 'some_name = other_name'), { line: 0, character: 0 });
        expect(positions).toHaveLength(8);
    });

    test('returns no candidates for an empty or comment-only file', () => {
        expect(getHoverWarmupPositions(['', '# comment'], { line: 0, character: 0 })).toEqual([]);
    });
});

describe('hasNativeHoverContent', () => {
    test('does not mark missing or empty provider results as ready', () => {
        expect(hasNativeHoverContent([])).toBe(false);
        expect(hasNativeHoverContent([{ contents: [] }])).toBe(false);
        expect(hasNativeHoverContent([{ contents: ['', { value: '  ' }] }])).toBe(false);
    });

    test('accepts actual native hover documentation or signatures', () => {
        expect(hasNativeHoverContent([{ contents: [{ value: 'def run() -> None' }] }])).toBe(true);
        expect(hasNativeHoverContent([{ contents: ['Module documentation'] }])).toBe(true);
    });
});