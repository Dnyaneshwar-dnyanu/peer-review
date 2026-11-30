const slugifyKey = (name, index) => {
    const base = String(name || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '');
    return base ? `${base}_${index + 1}` : `criterion_${index + 1}`;
};

const cleanCell = (val) => String(val || '').replace(/\s+/g, ' ').trim();

const parseNumericMarks = (raw) => {
    if (raw === undefined || raw === null) return null;
    const match = String(raw).match(/(\d+(?:\.\d+)?)/);
    if (!match) return null;
    const num = Number(match[1]);
    return Number.isFinite(num) && num > 0 ? num : null;
};

/**
 * Extract structured criteria from PDF tables when available.
 */
const extractFromTables = (mergedTables) => {
    if (!Array.isArray(mergedTables) || mergedTables.length === 0) return [];

    const criteria = [];
    for (const table of mergedTables) {
        if (!Array.isArray(table)) continue;

        for (const row of table) {
            if (!Array.isArray(row) || row.length < 2) continue;
            const cells = row.map(cleanCell).filter(Boolean);
            if (cells.length < 2) continue;

            const joined = cells.join(' ').toLowerCase();
            if (/criterion|criteria|parameter|component/.test(joined) && /mark|score|weight|point/.test(joined)) {
                continue; // header row
            }
            if (/^total\b/i.test(cells[0]) || /\btotal\s*(max|maximum)?\s*marks?\b/i.test(joined)) {
                continue; // total row
            }

            // Look for numeric marks cell (prefer rightmost numeric cell)
            let marksIndex = -1;
            for (let i = cells.length - 1; i >= 0; i--) {
                if (/^\d+(?:\.\d+)?(?:\s*(?:marks?|pts?|points?))?$/i.test(cells[i])) {
                    marksIndex = i;
                    break;
                }
            }
            if (marksIndex === -1) continue;

            const maxMarks = parseNumericMarks(cells[marksIndex]);
            if (!maxMarks) continue;

            const textCells = cells.filter((_, idx) => idx !== marksIndex);
            // Drop pure serial number first column like "1" or "1."
            if (textCells.length >= 2 && /^\d+\.?$/.test(textCells[0])) {
                textCells.shift();
            }

            const name = textCells[0];
            if (!name || name.length < 2) continue;
            const description = textCells.slice(1).join(' — ');

            criteria.push({
                name,
                description,
                maxMarks
            });
        }
    }

    return criteria;
};

/**
 * Extract total maximum marks and evaluation instructions from raw PDF text.
 */
const extractMetadataFromText = (text) => {
    const lines = String(text || '')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);

    let totalMaxMarks = null;
    const instructionLines = [];
    let inInstructions = false;

    for (const line of lines) {
        const totalMatch = line.match(
            /(?:total\s*(?:maximum|max)?\s*marks?|grand\s*total|maximum\s*marks)\s*[:=\-]?\s*(\d+(?:\.\d+)?)/i
        );
        if (totalMatch) {
            const parsed = Number(totalMatch[1]);
            if (Number.isFinite(parsed) && parsed > 0) {
                totalMaxMarks = parsed;
            }
        }

        if (/^(?:evaluation\s*)?(?:instructions|guidelines|rules|notes)\s*[:\-]?/i.test(line)) {
            inInstructions = true;
            const inline = line.replace(/^(?:evaluation\s*)?(?:instructions|guidelines|rules|notes)\s*[:\-]?\s*/i, '').trim();
            if (inline) instructionLines.push(inline);
            continue;
        }

        if (inInstructions) {
            if (/^(?:criteria|rubric|total|sl\.?\s*no|s\.?\s*no)/i.test(line)) {
                inInstructions = false;
            } else {
                instructionLines.push(line);
            }
        }
    }

    return {
        totalMaxMarks,
        evaluationInstructions: instructionLines.join('\n').trim()
    };
};

/**
 * Heuristic text line parser for evaluation rubrics.
 */
const extractCriteriaFromText = (text) => {
    const lines = String(text || '')
        .split('\n')
        .map((line) => line.replace(/\s+/g, ' ').trim())
        .filter(Boolean);

    const criteria = [];

    for (const line of lines) {
        if (/^--\s*\d+\s+of\s+\d+\s*--$/i.test(line)) continue;
        if (/^(?:total|grand\s*total|maximum\s*marks|evaluation\s*criteria|rubric)\b/i.test(line) && !/\(\s*\d+/.test(line)) {
            continue;
        }

        // Pattern 1: Tab/pipe separated: "1. Name | Description | 15"
        const delimitedParts = line.split(/\s*\|\s*|\t+/).map((p) => p.trim()).filter(Boolean);
        if (delimitedParts.length >= 2) {
            const last = delimitedParts[delimitedParts.length - 1];
            const marksMatch = last.match(/^(\d+(?:\.\d+)?)\s*(?:marks?|pts?|points?)?$/i);
            if (marksMatch) {
                const maxMarks = Number(marksMatch[1]);
                const body = delimitedParts.slice(0, -1);
                if (body.length >= 2 && /^\d+\.?$/.test(body[0])) body.shift();
                const name = body[0]?.replace(/^\d+[.)]\s*/, '').trim();
                const description = body.slice(1).join(' - ').trim();
                if (name && maxMarks > 0) {
                    criteria.push({ name, description, maxMarks });
                    continue;
                }
            }
        }

        // Pattern 2: "1. Problem Identification (15 marks): Clear explanation" or "Problem Identification - 15 Marks: ..."
        const numberedMatch = line.match(
            /^(?:\d+[.)]\s*)?([A-Za-z][A-Za-z0-9 &/,+()-]{2,80}?)\s*(?:\(|[-–:])\s*(\d+(?:\.\d+)?)\s*(?:marks?|pts?|points?)?\)?(?:\s*[:\-–]\s*(.*))?$/i
        );
        if (numberedMatch) {
            const name = numberedMatch[1].trim();
            const maxMarks = Number(numberedMatch[2]);
            const description = (numberedMatch[3] || '').trim();
            if (!/^total\b/i.test(name) && Number.isFinite(maxMarks) && maxMarks > 0) {
                criteria.push({ name, description, maxMarks });
                continue;
            }
        }

        // Pattern 3: Line ending with marks e.g. "Code Quality and Architecture   20"
        const trailingMarksMatch = line.match(
            /^(?:\d+[.)]\s*)?([A-Za-z][A-Za-z0-9 &/,+-]{2,80}?)\s+(\d+(?:\.\d+)?)\s*(?:marks?|pts?|points?)?$/i
        );
        if (trailingMarksMatch) {
            const name = trailingMarksMatch[1].trim();
            const maxMarks = Number(trailingMarksMatch[2]);
            if (!/^(total|semester|section|max|maximum)\b/i.test(name) && Number.isFinite(maxMarks) && maxMarks > 0 && maxMarks <= 1000) {
                criteria.push({ name, description: '', maxMarks });
                continue;
            }
        }

        // Pattern 4: Continuation description line if previous criterion has no description yet
        if (
            criteria.length > 0 &&
            !/^(?:total|instructions|guidelines|note|page)\b/i.test(line) &&
            line.length > 10 &&
            !/^\d+$/.test(line)
        ) {
            const prev = criteria[criteria.length - 1];
            prev.description = prev.description ? `${prev.description} ${line}` : line;
        }
    }

    return criteria;
};

/**
 * Extract structured rubric data from validated PDF text and optional tables.
 */
const extractRubricFromPdf = ({ extractedText, tableRows = [] }) => {
    const metadata = extractMetadataFromText(extractedText);
    const tableCriteria = extractFromTables(tableRows);
    const textCriteria = tableCriteria.length > 0 ? tableCriteria : extractCriteriaFromText(extractedText);

    const normalizedCriteria = textCriteria.map((item, idx) => ({
        criterionKey: slugifyKey(item.name, idx),
        name: String(item.name || '').trim(),
        description: String(item.description || '').trim(),
        maxMarks: Number(item.maxMarks),
        order: idx + 1
    }));

    const criteriaSum = normalizedCriteria.reduce((acc, c) => acc + (Number.isFinite(c.maxMarks) ? c.maxMarks : 0), 0);
    const totalMaxMarks = metadata.totalMaxMarks || (criteriaSum > 0 ? criteriaSum : 100);

    return {
        criteria: normalizedCriteria,
        totalMaxMarks,
        evaluationInstructions: metadata.evaluationInstructions,
        extractionWarnings: normalizedCriteria.length === 0
            ? ['Could not automatically detect individual criteria rows from the PDF. Please add or adjust criteria manually before confirming.']
            : []
    };
};

module.exports = {
    extractRubricFromPdf,
    extractCriteriaFromText,
    extractMetadataFromText,
    slugifyKey
};
