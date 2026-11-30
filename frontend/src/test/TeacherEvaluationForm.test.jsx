import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import TeacherEvaluationForm from '../components/TeacherEvaluationForm';
import api from '../api/axios';

vi.mock('../api/axios', () => ({
  default: {
    get: vi.fn(),
    put: vi.fn()
  }
}));

vi.mock('react-toastify', () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
    info: vi.fn()
  }
}));

describe('TeacherEvaluationForm', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('keeps teacher inputs independent of AI marks and saves criterion-wise teacher evaluation', async () => {
    api.get.mockResolvedValueOnce({
      data: {
        success: true,
        project: {
          _id: 'proj1',
          title: 'Mini Compiler',
          githubUrl: 'https://github.com/octocat/Hello-World',
          currentSubmissionVersion: 1,
          reviews: [
            { _id: 'r1', marks: 42, comment: 'Great peer project', reviewerID: { name: 'Bob', usn: '1MS23CS002' } }
          ]
        },
        rubric: {
          totalMaxMarks: 50,
          criteria: [
            { name: 'Problem Definition', description: 'Scope', maxMarks: 20, order: 1 },
            { name: 'Implementation', description: 'Code', maxMarks: 30, order: 2 }
          ]
        },
        teacherEvaluation: null,
        latestAIEvaluation: {
          totalAwardedMarks: 40,
          totalMaxMarks: 50,
          normalizedMarks: 80,
          report: {
            criteriaEvaluations: [
              { criterionName: 'Problem Definition', maxMarks: 20, awardedMarks: 16 },
              { criterionName: 'Implementation', maxMarks: 30, awardedMarks: 24 }
            ]
          }
        }
      }
    });

    api.put.mockResolvedValueOnce({
      data: {
        success: true,
        message: 'Teacher evaluation saved successfully.',
        teacherEvaluation: {
          totalMarks: 45,
          totalMaxMarks: 50,
          normalizedMarks: 90,
          evaluatedAt: '2026-11-30T15:00:00.000Z'
        }
      }
    });

    render(
      <TeacherEvaluationForm
        project={{
          _id: 'proj1',
          githubUrl: 'https://github.com/octocat/Hello-World',
          currentSubmissionVersion: 1
        }}
        maxMarks={50}
      />
    );

    const probInput = await screen.findByLabelText('Marks for Problem Definition');
    const implInput = screen.getByLabelText('Marks for Implementation');

    // AI marks must NEVER auto-fill teacher inputs
    expect(probInput.value).toBe('');
    expect(implInput.value).toBe('');
    expect(screen.getByText('AI Ref: 16 / 20')).toBeInTheDocument();
    expect(screen.getByText('Great peer project')).toBeInTheDocument();

    fireEvent.change(probInput, { target: { value: '18' } });
    fireEvent.change(implInput, { target: { value: '27' } });
    fireEvent.change(
      screen.getByPlaceholderText(/Write constructive academic feedback/i),
      { target: { value: 'Excellent architecture.' } }
    );

    fireEvent.click(screen.getByRole('button', { name: /save teacher evaluation/i }));

    await waitFor(() => {
      expect(api.put).toHaveBeenCalledWith(
        '/api/admin/projects/proj1/teacher-evaluation',
        expect.objectContaining({
          overallFeedback: 'Excellent architecture.',
          criteriaMarks: [
            { criterionName: 'Problem Definition', awardedMarks: 18, comment: '' },
            { criterionName: 'Implementation', awardedMarks: 27, comment: '' }
          ]
        })
      );
    });
  });
});
