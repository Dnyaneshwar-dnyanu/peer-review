import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import StudentProjectDetails from '../pages/StudentProjectDetails';
import AIEvaluationPanel from '../components/AIEvaluationPanel';
import FinalEvaluationSummary from '../components/FinalEvaluationSummary';
import api from '../api/axios';

vi.mock('../api/axios', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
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

describe('End-to-End Frontend Evaluation Flows', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders complete student project view with submission history, AI evaluation report, and published final marks breakdown', async () => {
    api.get.mockImplementation((url) => {
      if (url === '/api/projects/proj-e2e/getInfo') {
        return Promise.resolve({
          data: {
            success: true,
            project: {
              _id: 'proj-e2e',
              title: 'Raft Consensus Engine v2',
              description: 'Distributed log replication prototype',
              type: 'individual',
              currentSubmissionVersion: 2,
              githubUrl: 'https://github.com/octocat/Spoon-Knife',
              aiEvaluation: { status: 'COMPLETED', normalizedMarks: 82 },
              finalEvaluation: {
                status: 'PUBLISHED',
                aiMarks: 82,
                teacherMarks: 90,
                peerAvgMarks: 84,
                finalMarks: 85.3333333333,
                publishedAt: '2026-11-30T18:00:00.000Z'
              }
            },
            room: {
              _id: 'room-e2e',
              roomName: 'Distributed Systems',
              semester: 'VII',
              section: 'A',
              status: 'OPEN',
              aiEvaluationEnabled: true
            },
            submissionVersions: [
              {
                _id: 'sub2',
                version: 2,
                githubUrl: 'https://github.com/octocat/Spoon-Knife',
                documentationPdf: { filename: 'raft-v2.pdf', sizeBytes: 4096, pageCount: 3 },
                submittedAt: '2026-11-30T17:30:00.000Z'
              }
            ]
          }
        });
      }
      if (url === '/api/projects/proj-e2e/ai-evaluations') {
        return Promise.resolve({
          data: {
            success: true,
            evaluations: [
              {
                _id: 'eval-e2e',
                status: 'COMPLETED',
                modelName: 'gemini-2.5-flash',
                submissionVersion: 2,
                rubricVersion: 1,
                attempts: 1,
                totalAwardedMarks: 41,
                totalMaxMarks: 50,
                normalizedMarks: 82,
                report: {
                  projectInfoSummary: 'Raft Consensus Engine v2',
                  problemStatementAnalysis: 'Consensus under partitions.',
                  proposedSolutionAnalysis: 'Leader election & replication.',
                  technicalImplementationAnalysis: 'Verified Node.js implementation.',
                  architectureAndDesignAnalysis: 'Modular consensus state.',
                  technologiesUsed: ['Node.js', 'Vitest'],
                  criteriaEvaluations: [
                    {
                      criterionName: 'Problem Identification',
                      maxMarks: 20,
                      awardedMarks: 17,
                      reason: 'Clear scope',
                      evidence: 'Docs section 1',
                      confidence: 'HIGH'
                    }
                  ],
                  strengths: ['Clean protocol separation'],
                  weaknesses: ['Missing chaos tests'],
                  suggestions: ['Add partition tests'],
                  overallAssessment: 'Strong capstone submission.'
                }
              }
            ]
          }
        });
      }
      if (url === '/api/projects/proj-e2e/final-evaluation') {
        return Promise.resolve({
          data: {
            success: true,
            finalEvaluation: {
              status: 'PUBLISHED',
              aiMarks: 82,
              teacherMarks: 90,
              peerAvgMarks: 84,
              finalMarks: 85.3333333333,
              publishedAt: '2026-11-30T18:00:00.000Z',
              history: []
            }
          }
        });
      }
      return Promise.reject(new Error(`Unexpected GET ${url}`));
    });

    render(
      <MemoryRouter initialEntries={['/student/project/proj-e2e']}>
        <Routes>
          <Route path="/student/project/:projectID" element={<StudentProjectDetails />} />
        </Routes>
      </MemoryRouter>
    );

    expect(await screen.findByText('Raft Consensus Engine v2')).toBeInTheDocument();
    expect(screen.getByText('https://github.com/octocat/Spoon-Knife')).toBeInTheDocument();
    expect(await screen.findByText(/Strong capstone submission\./i)).toBeInTheDocument();
    expect(await screen.findByText('85.33 / 100')).toBeInTheDocument();
    expect(screen.getAllByText('82.00 / 100')).toHaveLength(2);
    expect(screen.getByText('90.00 / 100')).toBeInTheDocument();
    expect(screen.getByText('84.00 / 100')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /start ai evaluation/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /approve & publish/i })).not.toBeInTheDocument();
  });

  it('supports teacher triggering AI evaluation and publishing final marks across panels', async () => {
    api.get.mockImplementation((url) => {
      if (url === '/api/projects/proj-t/ai-evaluations') {
        return Promise.resolve({ data: { success: true, evaluations: [] } });
      }
      if (url === '/api/projects/proj-t/final-evaluation') {
        return Promise.resolve({
          data: {
            success: true,
            finalEvaluation: {
              status: 'READY_FOR_APPROVAL',
              aiMarks: 82,
              teacherMarks: 90,
              peerAvgMarks: 84,
              finalMarks: 85.3333333333,
              history: []
            }
          }
        });
      }
      return Promise.reject(new Error(`Unexpected GET ${url}`));
    });
    api.post.mockResolvedValue({ data: { success: true, message: 'OK', finalEvaluation: { status: 'PUBLISHED' } } });

    render(
      <>
        <AIEvaluationPanel
          project={{
            _id: 'proj-t',
            currentSubmissionVersion: 1,
            githubUrl: 'https://github.com/octocat/Hello-World',
            aiEvaluation: { status: 'NOT_STARTED' }
          }}
          isTeacher={true}
          roomRubricConfirmed={true}
        />
        <FinalEvaluationSummary
          project={{ _id: 'proj-t', title: 'Capstone App' }}
          isTeacher={true}
        />
      </>
    );

    const startBtn = await screen.findByRole('button', { name: /start ai evaluation/i });
    fireEvent.click(startBtn);

    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith('/api/admin/projects/proj-t/ai-evaluate');
    });

    const publishBtn = await screen.findByRole('button', { name: /approve & publish final marks/i });
    fireEvent.click(publishBtn);
    fireEvent.click(screen.getByRole('button', { name: /^confirm$/i }));

    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith('/api/admin/projects/proj-t/publish-final-marks');
    });
  });
});
