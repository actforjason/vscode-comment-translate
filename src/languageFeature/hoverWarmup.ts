interface WarmupPosition {
    line: number;
    character: number;
}

const keywords = new Set([
    'False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break',
    'class', 'continue', 'def', 'del', 'elif', 'else', 'except', 'finally',
    'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal',
    'not', 'or', 'pass', 'raise', 'return', 'try', 'while', 'with', 'yield',
]);

/** Bounded symbol probes: avoid warming Python on a blank line, comment, or keyword. */
export function getHoverWarmupPositions(
    lines: readonly string[], preferred: WarmupPosition
): WarmupPosition[] {
    const positions: WarmupPosition[] = [];
    const seen = new Set<string>();
    const addLine = (line: number, preferredCharacter?: number) => {
        const text = lines[line];
        if (text === undefined || /^\s*(#|\/\/)/.test(text)) return;
        const matches = [...text.matchAll(/[A-Za-z_]\w*/g)].filter(match => !keywords.has(match[0]));
        if (preferredCharacter !== undefined) {
            matches.sort((a, b) => Math.abs(a.index! - preferredCharacter) - Math.abs(b.index! - preferredCharacter));
        }
        for (const match of matches) {
            const character = match.index!;
            const key = `${line}:${character}`;
            if (!seen.has(key) && positions.length < 8) {
                seen.add(key);
                positions.push({ line, character });
            }
        }
    };
    addLine(preferred.line, preferred.character);
    for (let line = 0; line < Math.min(lines.length, 100) && positions.length < 8; line++) {
        addLine(line);
    }
    return positions;
}

/** Empty provider results are not evidence that the language service is ready. */
export function hasNativeHoverContent(hovers: readonly {
    contents: readonly (string | { value: string })[];
}[]): boolean {
    return hovers.some(hover => hover.contents.some(content =>
        (typeof content === 'string' ? content : content.value).trim().length > 0));
}