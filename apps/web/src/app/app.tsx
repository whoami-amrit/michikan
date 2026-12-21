import { AlertCircleIcon, RotateCwIcon } from '@hugeicons/core-free-icons';
import { useEffect, useState } from 'react';
import { ErrorBoundary, getErrorMessage } from 'react-error-boundary';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { useSWRConfig } from 'swr';

import { Button } from '@/components/ui/button';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import { Icon } from '@/components/ui/icon';
import { Spinner } from '@/components/ui/spinner';
import { Toaster } from '@/components/ui/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import { MainContextProvider } from '@/lib/contexts/main/provider';
import { UserContextProvider } from '@/lib/contexts/user/provider';
import { checkAuthSession } from '@/lib/utils';

import { AuthFormPage, VerifyEmailPage } from './auth';
import { JobDetailPage } from './jobs/detail';
import JobsPage from './jobs/list';
import { NewJobPage } from './jobs/new';
import Layout from './layout';
import { ResumeDetailPage } from './resumes/detail';
import { ResumeDraftPage } from './resumes/draft';
import ResumesPage from './resumes/list';
import { NewResumePage } from './resumes/new';
import { TryResumePage } from './resumes/try';
import UserPage from './user';

type RootAuthState =
  | { status: 'loading' }
  | { status: 'authenticated'; verified: boolean }
  | { status: 'unauthenticated' };

function RootRoute() {
  const [authState, setAuthState] = useState<RootAuthState>({ status: 'loading' });

  useEffect(() => {
    const controller = new AbortController();

    void checkAuthSession(controller.signal).then((user) => {
      if (controller.signal.aborted) {
        return;
      }

      setAuthState(
        user ? { status: 'authenticated', verified: user.verified } : { status: 'unauthenticated' },
      );
    });

    return () => {
      controller.abort();
    };
  }, []);

  if (authState.status === 'loading') {
    return (
      <div className="flex h-screen w-screen items-center justify-center">
        <Spinner className="size-8" />
      </div>
    );
  }

  if (authState.status === 'authenticated') {
    return <Navigate to={authState.verified ? '/resumes' : '/verify-email'} replace />;
  }

  return <Navigate to="/try" replace />;
}

function App() {
  const { mutate } = useSWRConfig();

  return (
    <main>
      <Toaster />
      <ErrorBoundary
        fallbackRender={({ resetErrorBoundary, error }) => (
          <Empty className="h-screen">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Icon icon={AlertCircleIcon} />
              </EmptyMedia>
              <EmptyTitle>Something went wrong :/</EmptyTitle>
              <EmptyDescription>
                {getErrorMessage(error)}
                <br />
                Rest assured we are working on fixing this.
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button
                onClick={() => {
                  resetErrorBoundary();
                  void mutate(() => true, undefined, { revalidate: false });
                }}
                variant="outline"
                size="sm"
              >
                <Icon icon={RotateCwIcon} />
                Retry
              </Button>
            </EmptyContent>
          </Empty>
        )}
      >
        <MainContextProvider>
          <TooltipProvider>
            <BrowserRouter>
              <Routes>
                <Route path="/" element={<RootRoute />} />
                <Route path="/try" element={<TryResumePage />} />
                <Route>
                  <Route path="/signup" element={<AuthFormPage type="signup" />} />
                  <Route path="/login" element={<AuthFormPage type="login" />} />
                  <Route path="/verify-email" element={<VerifyEmailPage />} />
                </Route>
                <Route
                  element={
                    <UserContextProvider>
                      <Layout />
                    </UserContextProvider>
                  }
                >
                  <Route path="jobs">
                    <Route index element={<JobsPage />} />
                    <Route path="new" element={<NewJobPage />} />
                    <Route path=":id" element={<JobDetailPage />} />
                  </Route>
                  <Route path="user" element={<UserPage />} />
                  <Route path="resumes">
                    <Route index element={<ResumesPage />} />
                    <Route path="new" element={<NewResumePage />} />
                    <Route path="drafts/:id" element={<ResumeDraftPage />} />
                    <Route path=":id" element={<ResumeDetailPage />} />
                  </Route>
                  <Route path="*" element={<Navigate to="/resumes" replace />} />
                </Route>
              </Routes>
            </BrowserRouter>
          </TooltipProvider>
        </MainContextProvider>
      </ErrorBoundary>
    </main>
  );
}

export default App;
