import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import AIEvaluationPanel from '../components/AIEvaluationPanel';
import api from '../api/axios';

vi.mock('../api/axios', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn()
  }
}));

vi.mock('react-toastify', () => ({
  toast: {
    error: vi.fn(),
    info: vi.fn(),
    success: vi.fn()
  }
}));

describe('AIEvaluationPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const sampleProject = {
    _id: 'proj1',
    currentSubmissionVersion: 1,
    githubUrl: 'https://github.com/octocat/Hello-World',
    aiEvaluation: { status: 'NOT_STARTED' }
  };

  it('allows teacher to trigger AI evaluation and renders completed report', async () => {
    api.get.mockResolvedValueOnce({
      data: { success: true, evaluations: [] }
    });
    api.post.mockResolvedValueOnce({
      data: { success: true, message: 'AI evaluation queued for submission v1.' }
    });
    api.get.mockResolvedValueOnce({
      data: {
        success: true,
        evaluations: [
          {
            _id: 'eval1',
            status: 'COMPLETED',
            modelName: 'gemini-2.5-flash',
            submissionVersion: 1,
            rubricVersion: 1,
            attempts: 1,
            totalAwardedMarks: 41,
            totalMaxMarks: 50,
            normalizedMarks: 82,
            report: {
              problemStatementAnalysis: 'Clear problem statement.',
              proposedSolutionAnalysis: 'Well structured solution.',
              technicalImplementationAnalysis: 'Good Express and React code.',
              architectureAndDesignAnalysis: 'Modular services.',
              technologiesUsed: ['React', 'Node.js'],
              criteriaEvaluations: [
                {
                  criterionName: 'Problem Identification',
                  maxMarks: 20,
                  awardedMarks: 17,
                  reason: 'Strong problem framing.',
                  evidence: 'PDF section 1',
                  confidence: 'HIGH'
                }
              ],
              strengths: ['Clean API'],
              weaknesses: ['Missing edge tests'],
              suggestions: ['Add more tests'],
              overallAssessment: 'Solid academic submission.'
            }
          }
        ]
      }
    });

    render(
      <AIEvaluationPanel
        project={sampleProject}
        isTeacher={true}
        roomRubricConfirmed={true}
      />
    );

    const triggerBtn = await screen.findByRole('button', { name: /start ai evaluation/i });
    fireEvent.click(triggerBtn);

    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith('/api/admin/projects/proj1/ai-evaluate');
    });

    expect(await screen.findByText('41 / 50')).toBeInTheDocument();
    expect(screen.getByText('82.00 / 100')).toBeInTheDocument();
    expect(screen.getByText('Problem Identification')).toBeInTheDocument();
    expect(screen.getByText(/AI-generated evaluation\. Marks and feedback are suggestions/i)).toBeInTheDocument();

    const createObjectUrlSpy = vi.fn(() => 'blob:mock-url');
    const revokeObjectUrlSpy = vi.fn();
    window.URL.createObjectURL = createObjectUrlSpy;
    window.URL.revokeObjectURL = revokeObjectUrlSpy;

    api.get.mockResolvedValueOnce({
      data: new Blob(['%PDF-1.4 mock'], { type: 'application/pdf' }),
      headers: { 'content-disposition': 'attachment; filename="report.pdf"' }
    });

    const downloadBtn = screen.getByRole('button', { name: /download report \(pdf\)/i });
    fireEvent.click(downloadBtn);

    await waitFor(() => {
      expect(api.get).toHaveBeenCalledWith(
        '/api/projects/proj1/ai-evaluations/eval1/pdf',
        expect.objectContaining({ responseType: 'blob' })
      );
    });
  });

  it('hides trigger button for student view and shows failed error details', async () => {
    api.get.mockResolvedValueOnce({
      data: {
        success: true,
        evaluations: [
          {
            _id: 'eval2',
            status: 'FAILED',
            modelName: 'gemini-2.5-flash',
            submissionVersion: 1,
            errorCode: 'QUOTA_EXHAUSTED',
            errorMessage: 'Free-tier quota exhausted.'
          }
        ]
      }
    });

    render(
      <AIEvaluationPanel
        project={{ ...sampleProject, aiEvaluation: { status: 'FAILED' } }}
        isTeacher={false}
        roomRubricConfirmed={true}
      />
    );

    expect(await screen.findByText(/Evaluation Failed \(QUOTA_EXHAUSTED\)/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /retry ai evaluation/i })).not.toBeInTheDocument();
  });

  it('switches away from a previous FAILED evaluation when teacher clicks Retry AI Evaluation', async () => {
    const failedEval = {
      _id: 'eval-old-failed',
      status: 'FAILED',
      modelName: 'gemini-3.5-flash-lite',
      submissionVersion: 1,
      errorCode: 'GITHUB_RATE_LIMITED',
      errorMessage: 'Old failure'
    };
    const newCompletedEval = {
      _id: 'eval-new-ok',
      status: 'COMPLETED',
      modelName: 'gemini-3.5-flash-lite',
      submissionVersion: 1,
      rubricVersion: 1,
      attempts: 2,
      totalAwardedMarks: 45,
      totalMaxMarks: 50,
      normalizedMarks: 90,
      report: {
        problemStatementAnalysis: 'Strong problem.',
        proposedSolutionAnalysis: 'Clear solution.',
        technicalImplementationAnalysis: 'Tested implementation.',
        architectureAndDesignAnalysis: 'Modular design.',
        technologiesUsed: ['Node.js'],
        criteriaEvaluations: [],
        strengths: ['Clean'],
        weaknesses: [],
        suggestions: [],
        overallAssessment: 'Retry succeeded.'
      }
    };

    api.get.mockResolvedValueOnce({
      data: { success: true, evaluations: [failedEval] }
    });
    api.post.mockResolvedValueOnce({
      data: {
        success: true,
        message: 'Queued',
        evaluation: { _id: 'eval-new-ok', status: 'PENDING', submissionVersion: 1 }
      }
    });
    api.get.mockResolvedValueOnce({
      data: { success: true, evaluations: [newCompletedEval, failedEval] }
    });

    render(
      <AIEvaluationPanel
        project={{ ...sampleProject, aiEvaluation: { status: 'FAILED' } }}
        isTeacher={true}
        roomRubricConfirmed={true}
      />
    );

    expect(await screen.findByText(/Evaluation Failed \(GITHUB_RATE_LIMITED\)/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /retry ai evaluation/i }));

    expect(await screen.findByText('Retry succeeded.')).toBeInTheDocument();
    expect(screen.queryByText(/Evaluation Failed \(GITHUB_RATE_LIMITED\)/i)).not.toBeInTheDocument();
  });
});
