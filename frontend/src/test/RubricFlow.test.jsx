import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import RubricEditor from '../components/RubricEditor';
import CreateRoom from '../pages/CreateRoom';
import api from '../api/axios';
import { toast } from 'react-toastify';

const mockNavigate = vi.fn();

vi.mock('../api/axios', () => ({
  default: {
    post: vi.fn(),
    get: vi.fn(),
    put: vi.fn()
  }
}));

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mockNavigate
  };
});

vi.mock('react-toastify', () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
    info: vi.fn()
  }
}));

describe('RubricEditor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('prevents confirming when criteria sum does not match totalMaxMarks', () => {
    const onToggleConfirm = vi.fn();
    render(
      <RubricEditor
        criteria={[
          { name: 'Problem Identification', description: 'Clear statement', maxMarks: 20 }
        ]}
        totalMaxMarks={50}
        evaluationInstructions="Grade strictly"
        onChange={vi.fn()}
        confirmed={false}
        onToggleConfirm={onToggleConfirm}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /confirm rubric/i }));

    expect(onToggleConfirm).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringMatching(/sum of criterion max marks/i)
    );
  });

  it('confirms when criteria are valid and sum equals totalMaxMarks', () => {
    const onToggleConfirm = vi.fn();
    render(
      <RubricEditor
        criteria={[
          { name: 'Problem Identification', description: 'Clear statement', maxMarks: 20 },
          { name: 'Implementation', description: 'Working code', maxMarks: 30 }
        ]}
        totalMaxMarks={50}
        evaluationInstructions="Grade strictly"
        onChange={vi.fn()}
        confirmed={false}
        onToggleConfirm={onToggleConfirm}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /confirm rubric/i }));

    expect(onToggleConfirm).toHaveBeenCalledWith(true);
    expect(toast.success).toHaveBeenCalled();
  });
});

describe('CreateRoom with Evaluation Criteria PDF', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('uploads criteria PDF, allows confirmation, and creates classroom with rubric', async () => {
    api.post.mockImplementation((url) => {
      if (url === '/api/admin/rubrics/upload') {
        return Promise.resolve({
          data: {
            success: true,
            rubric: {
              _id: 'rubric123',
              version: 1,
              sourcePdf: { filename: 'criteria.pdf' },
              totalMaxMarks: 50,
              evaluationInstructions: 'Check git history',
              criteria: [
                { criterionKey: 'problem_1', name: 'Problem', description: 'Desc', maxMarks: 20, order: 1 },
                { criterionKey: 'impl_2', name: 'Implementation', description: 'Code', maxMarks: 30, order: 2 }
              ]
            },
            extractionWarnings: []
          }
        });
      }
      if (url === '/api/admin/createRoom') {
        return Promise.resolve({
          data: {
            success: true,
            room: { _id: 'room123', roomName: 'AI Capstone' }
          }
        });
      }
      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    });

    const { container } = render(
      <MemoryRouter>
        <CreateRoom />
      </MemoryRouter>
    );

    fireEvent.change(screen.getByPlaceholderText(/Room Name/i), {
      target: { value: 'AI Capstone' }
    });

    const selects = container.querySelectorAll('select');
    fireEvent.change(selects[0], { target: { value: 'VI' } });
    fireEvent.change(selects[1], { target: { value: 'A' } });

    const fileInput = container.querySelector('input[type="file"]');
    const pdfFile = new File(['%PDF-1.4 sample'], 'criteria.pdf', { type: 'application/pdf' });
    fireEvent.change(fileInput, { target: { files: [pdfFile] } });

    expect(await screen.findByText(/Review Evaluation Rubric/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /confirm rubric/i }));
    fireEvent.click(screen.getByRole('button', { name: /create classroom/i }));

    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith(
        '/api/admin/createRoom',
        expect.objectContaining({
          roomName: 'AI Capstone',
          semester: 'VI',
          section: 'A',
          aiEvaluationEnabled: true,
          rubricId: 'rubric123',
          totalMaxMarks: 50
        })
      );
      expect(mockNavigate).toHaveBeenCalledWith('/admin/dashboard');
    });
  });
});
