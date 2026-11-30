import { FaPlus, FaTrash, FaCheckCircle, FaEdit } from "react-icons/fa";
import { toast } from "react-toastify";

function RubricEditor({
  criteria = [],
  totalMaxMarks = "",
  evaluationInstructions = "",
  onChange,
  confirmed = false,
  onToggleConfirm,
  readOnly = false
}) {
  const numericTotal = Number(totalMaxMarks) || 0;
  const criteriaSum = criteria.reduce((sum, item) => sum + (Number(item.maxMarks) || 0), 0);
  const roundedSum = Math.round(criteriaSum * 100) / 100;
  const isSumMatched = numericTotal > 0 && Math.abs(roundedSum - numericTotal) <= 0.01;

  const updateState = (next) => {
    if (!onChange) return;
    onChange({
      criteria: next.criteria ?? criteria,
      totalMaxMarks: next.totalMaxMarks ?? totalMaxMarks,
      evaluationInstructions: next.evaluationInstructions ?? evaluationInstructions
    });
  };

  const handleCriterionChange = (index, field, value) => {
    const updated = criteria.map((item, idx) =>
      idx === index ? { ...item, [field]: value } : item
    );
    updateState({ criteria: updated });
  };

  const addCriterion = () => {
    const updated = [
      ...criteria,
      {
        criterionKey: `criterion_${criteria.length + 1}`,
        name: "",
        description: "",
        maxMarks: "",
        order: criteria.length + 1
      }
    ];
    updateState({ criteria: updated });
  };

  const removeCriterion = (index) => {
    const updated = criteria
      .filter((_, idx) => idx !== index)
      .map((item, idx) => ({ ...item, order: idx + 1 }));
    updateState({ criteria: updated });
  };

  const handleConfirmClick = () => {
    if (confirmed) {
      onToggleConfirm?.(false);
      return;
    }

    if (!numericTotal || numericTotal <= 0) {
      toast.error("Total maximum marks must be a positive number.");
      return;
    }

    if (criteria.length === 0) {
      toast.error("Please add at least one evaluation criterion.");
      return;
    }

    const names = new Set();
    for (let i = 0; i < criteria.length; i++) {
      const c = criteria[i];
      const trimmedName = String(c.name || "").trim();
      const marks = Number(c.maxMarks);

      if (!trimmedName) {
        toast.error(`Criterion #${i + 1} must have a name.`);
        return;
      }
      if (names.has(trimmedName.toLowerCase())) {
        toast.error(`Duplicate criterion name "${trimmedName}".`);
        return;
      }
      names.add(trimmedName.toLowerCase());

      if (!Number.isFinite(marks) || marks <= 0) {
        toast.error(`Criterion "${trimmedName}" must have positive numeric max marks.`);
        return;
      }
    }

    if (!isSumMatched) {
      toast.error(
        `Sum of criterion max marks (${roundedSum}) must equal total max marks (${numericTotal}).`
      );
      return;
    }

    onToggleConfirm?.(true);
    toast.success("Evaluation rubric confirmed!");
  };

  const isLocked = readOnly || confirmed;

  return (
    <div className="space-y-4 p-4 rounded-xl bg-slate-900/40 border border-slate-700/40 backdrop-blur-md">
      {/* Header & Summary */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/10 pb-3">
        <div>
          <h3 className="text-lg font-semibold text-white">Review Evaluation Rubric</h3>
          <p className="text-xs text-white/60">
            Verify criterion names, descriptions, and maximum marks before confirming.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
          <span
            className={`px-3 py-1 rounded-full border ${
              isSumMatched
                ? "bg-emerald-500/20 text-emerald-200 border-emerald-400/30"
                : "bg-yellow-500/10 text-yellow-200 border-yellow-400/30"
            }`}
          >
            Sum: {roundedSum} / {numericTotal || 0}
          </span>

          {confirmed && (
            <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-emerald-500/20 text-emerald-200 border border-emerald-400/30">
              <FaCheckCircle /> Confirmed
            </span>
          )}
        </div>
      </div>

      {/* Total Max Marks & Instructions */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label className="block text-xs text-white/70 mb-1">Total Max Marks</label>
          <input
            type="number"
            min="1"
            step="any"
            disabled={isLocked}
            value={totalMaxMarks}
            onChange={(e) => updateState({ totalMaxMarks: e.target.value })}
            placeholder="e.g. 100"
            className="w-full p-2.5 rounded-lg bg-white/20 text-white placeholder-white/60 border border-white/30 focus:bg-white/30 outline-none disabled:opacity-60"
          />
        </div>

        <div className="sm:col-span-2">
          <label className="block text-xs text-white/70 mb-1">Evaluation Instructions</label>
          <textarea
            rows="2"
            disabled={isLocked}
            value={evaluationInstructions}
            onChange={(e) => updateState({ evaluationInstructions: e.target.value })}
            placeholder="General instructions or grading guidelines from the criteria PDF..."
            className="w-full p-2.5 rounded-lg bg-white/20 text-white placeholder-white/60 border border-white/30 focus:bg-white/30 outline-none resize-y disabled:opacity-60"
          />
        </div>
      </div>

      {/* Criteria Rows */}
      <div className="space-y-3">
        {criteria.length === 0 ? (
          <p className="text-sm text-yellow-200 bg-yellow-500/10 border border-yellow-400/30 rounded-lg p-3">
            No criteria rows detected yet. Click &ldquo;Add Criterion&rdquo; below to define your rubric.
          </p>
        ) : (
          criteria.map((criterion, index) => (
            <div
              key={index}
              className="p-3 rounded-xl bg-white/10 border border-white/20 space-y-2"
            >
              <div className="flex flex-col sm:flex-row gap-2">
                <div className="flex-1">
                  <label className="block text-[11px] text-white/60 mb-1">
                    Criterion #{index + 1} Name
                  </label>
                  <input
                    type="text"
                    disabled={isLocked}
                    value={criterion.name}
                    onChange={(e) => handleCriterionChange(index, "name", e.target.value)}
                    placeholder="e.g. Problem Identification"
                    className="w-full p-2 rounded-lg bg-white/20 text-white placeholder-white/60 border border-white/30 focus:bg-white/30 outline-none text-sm disabled:opacity-60"
                  />
                </div>

                <div className="w-full sm:w-32">
                  <label className="block text-[11px] text-white/60 mb-1">Max Marks</label>
                  <input
                    type="number"
                    min="0.5"
                    step="any"
                    disabled={isLocked}
                    value={criterion.maxMarks}
                    onChange={(e) => handleCriterionChange(index, "maxMarks", e.target.value)}
                    placeholder="Marks"
                    className="w-full p-2 rounded-lg bg-white/20 text-white placeholder-white/60 border border-white/30 focus:bg-white/30 outline-none text-sm disabled:opacity-60"
                  />
                </div>

                {!isLocked && (
                  <div className="flex items-end">
                    <button
                      type="button"
                      onClick={() => removeCriterion(index)}
                      aria-label={`Remove criterion ${index + 1}`}
                      className="p-2.5 rounded-lg bg-red-500/20 text-red-200 border border-red-400/30 hover:bg-red-500/30 transition"
                    >
                      <FaTrash className="text-sm" />
                    </button>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-[11px] text-white/60 mb-1">Description</label>
                <input
                  type="text"
                  disabled={isLocked}
                  value={criterion.description}
                  onChange={(e) => handleCriterionChange(index, "description", e.target.value)}
                  placeholder="Criterion expectations and scoring guidance"
                  className="w-full p-2 rounded-lg bg-white/20 text-white placeholder-white/60 border border-white/30 focus:bg-white/30 outline-none text-sm disabled:opacity-60"
                />
              </div>
            </div>
          ))
        )}
      </div>

      {/* Footer Actions */}
      {!readOnly && (
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          {!confirmed ? (
            <button
              type="button"
              onClick={addCriterion}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-500/20 text-indigo-200 border border-indigo-400/30 hover:bg-indigo-500/30 transition text-sm font-semibold"
            >
              <FaPlus /> Add Criterion
            </button>
          ) : (
            <span className="text-xs text-emerald-200">
              Rubric locked and ready to save.
            </span>
          )}

          {onToggleConfirm && (
            <button
              type="button"
              onClick={handleConfirmClick}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition ${
                confirmed
                  ? "bg-white/10 text-white border border-white/20 hover:bg-white/20"
                  : "bg-white text-indigo-900 hover:bg-gray-200"
              }`}
            >
              {confirmed ? (
                <>
                  <FaEdit /> Edit Criteria
                </>
              ) : (
                <>
                  <FaCheckCircle /> Confirm Rubric
                </>
              )}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export default RubricEditor;
