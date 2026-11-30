import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import AddProject from '../components/AddProject';
import StudentProjectDetails from '../pages/StudentProjectDetails';
import api from '../api/axios';
import { toast } from 'react-toastify';

vi.mock('../api/axios', () => ({
  default: {
    post: vi.fn(),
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

describe('AddProject with PDF and GitHub submission', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('requires PDF and GitHub URL when AI evaluation is enabled and submits FormData', async () => {
    const onClose = vi.fn();
    api.post.mockResolvedValueOnce({
      data: { success: true, project: { _id: 'p1' } }
    });

    const { container } = render(
      <MemoryRouter initialEntries={['/student/room/ABC123/room1']}>
        <Routes>
          <Route
            path="/student/room/:roomCode/:roomID"
            element={<AddProject onClose={onClose} aiEvaluationEnabled={true} />}
          />
        </Routes>
      </MemoryRouter>
    );

    fireEvent.change(screen.getByPlaceholderText('Project title'), {
      target: { value: 'AI Grader App' }
    });

    // Submitting without PDF triggers validation error
    fireEvent.click(screen.getByRole('button', { name: /submit project/i }));
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringMatching(/documentation PDF is required/i)
    );
    expect(api.post).not.toHaveBeenCalled();

    fireEvent.change(
      screen.getByPlaceholderText('https://github.com/username/repository'),
      { target: { value: 'https://github.com/octocat/Hello-World' } }
    );

    const fileInput = container.querySelector('input[type="file"]');
    const pdfFile = new File(['%PDF-1.4 sample docs'], 'project-docs.pdf', {
      type: 'application/pdf'
    });
    fireEvent.change(fileInput, { target: { files: [pdfFile] } });

    expect(screen.getByText('project-docs.pdf')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /submit project/i }));

    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith(
        '/api/projects/add/room1',
        expect.any(FormData),
        expect.objectContaining({
          timeout: 60000
        })
      );
      expect(onClose).toHaveBeenCalled();
    });
  });
});

describe('StudentProjectDetails', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('displays submission artifacts, version history, and allows updating submission when room is OPEN', async () => {
    api.get.mockResolvedValue({
      data: {
        success: true,
        project: {
          _id: 'proj1',
          title: 'AI Grader App',
          description: 'Automated project review',
          student: { name: 'Alice', usn: '1MS23CS001' },
          githubUrl: 'https://github.com/octocat/Hello-World',
          currentSubmissionVersion: 1,
          submittedAt: '2026-11-30T10:00:00.000Z',
          avgMarks: 0,
          reviews: [],
          latestSubmissionId: {
            documentationPdf: { fileId: 'file1', filename: 'docs-v1.pdf' }
          }
        },
        room: {
          _id: 'room1',
          roomName: 'Capstone',
          semester: 'VI',
          section: 'A',
          status: 'OPEN',
          aiEvaluationEnabled: true
        },
        submissionVersions: [
          {
            _id: 'sub1',
            version: 1,
            title: 'AI Grader App',
            githubUrl: 'https://github.com/octocat/Hello-World',
            submittedAt: '2026-11-30T10:00:00.000Z',
            documentationPdf: { fileId: 'file1', filename: 'docs-v1.pdf' }
          }
        ]
      }
    });

    api.put.mockResolvedValueOnce({
      data: { success: true, message: 'Submission updated to version 2.' }
    });

    render(
      <MemoryRouter initialEntries={['/student/project/proj1']}>
        <Routes>
          <Route path="/student/project/:projectID" element={<StudentProjectDetails />} />
        </Routes>
      </MemoryRouter>
    );

    expect(await screen.findByText('AI Grader App')).toBeInTheDocument();
    expect(screen.getByText('https://github.com/octocat/Hello-World')).toBeInTheDocument();
    expect(screen.getByText(/View Documentation PDF/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /update submission/i }));
    expect(screen.getByText('Update Project Submission')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /save new version/i }));

    await waitFor(() => {
      expect(api.put).toHaveBeenCalledWith(
        '/api/projects/proj1/submission',
        expect.any(FormData),
        expect.objectContaining({ timeout: 60000 })
      );
    });
  });
});
