import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import FinalEvaluationSummary from '../components/FinalEvaluationSummary';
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
    success: vi.fn(),
    info: vi.fn()
  }
}));

describe('FinalEvaluationSummary', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('displays equal-weight breakdown for teacher and publishes final marks after confirmation', async () => {
    api.get.mockResolvedValueOnce({
      data: {
        success: true,
        finalEvaluation: {
          status: 'READY_FOR_APPROVAL',
          aiMarks: 82,
          teacherMarks: 90,
          peerAvgMarks: 85,
          finalMarks: 85.6666666667,
          history: []
        }
      }
    });

    api.post.mockResolvedValueOnce({
      data: {
        success: true,
        message: 'Final marks approved and published.',
        finalEvaluation: {
          status: 'PUBLISHED',
          aiMarks: 82,
          teacherMarks: 90,
          peerAvgMarks: 85,
          finalMarks: 85.6666666667,
          publishedAt: '2026-11-30T18:00:00.000Z',
          history: []
        }
      }
    });

    render(
      <FinalEvaluationSummary
        project={{ _id: 'proj1', title: 'Packet Analyzer' }}
        isTeacher={true}
      />
    );

    expect(await screen.findByText('85.67 / 100')).toBeInTheDocument();
    expect(screen.getByText('82.00 / 100')).toBeInTheDocument();
    expect(screen.getByText('90.00 / 100')).toBeInTheDocument();
    expect(screen.getByText('85.00 / 100')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /approve & publish final marks/i }));
    fireEvent.click(screen.getByRole('button', { name: /^confirm$/i }));

    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith('/api/admin/projects/proj1/publish-final-marks');
    });
  });

  it('shows pending notice to student when unpublished and hides teacher controls', async () => {
    api.get.mockResolvedValueOnce({
      data: {
        success: true,
        finalEvaluation: {
          status: 'PENDING',
          published: false,
          finalMarks: null
        }
      }
    });

    render(
      <FinalEvaluationSummary
        project={{ _id: 'proj1', title: 'Packet Analyzer' }}
        isTeacher={false}
      />
    );

    expect(await screen.findByText(/Final marks are currently/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /approve & publish/i })).not.toBeInTheDocument();
  });
});
