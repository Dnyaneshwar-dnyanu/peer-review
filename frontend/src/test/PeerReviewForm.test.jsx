import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import EvaluateProject from '../components/EvaluateProject';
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

describe('EvaluateProject criterion-wise peer review', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders rubric criterion inputs and submits criteriaMarks payload', async () => {
    api.get.mockImplementation((url) => {
      if (url.includes('/getComments/')) {
        return Promise.resolve({
          data: {
            success: true,
            avgMarks: 0,
            reviews: [],
            peerEvaluationSummary: { validReviewCount: 0 }
          }
        });
      }
      if (url.includes('/isUserProject')) {
        return Promise.resolve({ data: { status: false } });
      }
      if (url.includes('/review-status')) {
        return Promise.resolve({ data: { status: false } });
      }
      if (url.includes('/rubric')) {
        return Promise.resolve({
          data: {
            success: true,
            rubric: {
              totalMaxMarks: 50,
              criteria: [
                { name: 'Design', description: 'Architecture', maxMarks: 20, order: 1 },
                { name: 'Implementation', description: 'Code quality', maxMarks: 30, order: 2 }
              ]
            }
          }
        });
      }
      return Promise.reject(new Error(`Unexpected GET ${url}`));
    });

    api.post.mockResolvedValueOnce({
      data: { success: true, message: 'Review added successfully!' }
    });

    render(
      <EvaluateProject
        project={{
          _id: 'proj1',
          title: 'Raft KV Store',
          description: 'Consensus app',
          avgMarks: 0,
          student: { name: 'Alice', usn: '1MS23CS001' }
        }}
        maxMarks={50}
      />
    );

    const designInput = await screen.findByLabelText('Peer marks for Design');
    const implInput = screen.getByLabelText('Peer marks for Implementation');

    fireEvent.change(designInput, { target: { value: '17' } });
    fireEvent.change(implInput, { target: { value: '26' } });
    fireEvent.change(screen.getByPlaceholderText('Write feedback about the project'), {
      target: { value: 'Clean implementation.' }
    });

    fireEvent.click(screen.getByRole('button', { name: /submit feedback/i }));

    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith('/api/projects/addReview/proj1', {
        criteriaMarks: [
          { criterionName: 'Design', awardedMarks: 17, comment: '' },
          { criterionName: 'Implementation', awardedMarks: 26, comment: '' }
        ],
        comment: 'Clean implementation.'
      });
    });
  });
});
