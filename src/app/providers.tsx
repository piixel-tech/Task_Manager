import React, { useEffect } from 'react';
import { RouterProvider } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from '../services/queryClient';
import { installRealtimeCache } from '../services/realtimeCache';
import { router } from './router';
import { ToastHost } from '../components/ui/ToastHost';
import { ConfirmHost } from '../components/ui/ConfirmHost';
import { ProgressToastHost } from '../components/ui/ProgressToastHost';
import { FilePreviewHost } from '../components/ui/FilePreviewHost';
import { TooltipHost } from '../components/ui/TooltipHost';
import { installFormValidation } from '../utils/formValidation';
import { installStackedTables } from '../utils/stackedTables';
import { installRoutePrefetch } from './prefetch';
import { installAutoUpdate } from '../utils/autoUpdate';

export const AppProviders: React.FC = () => {
  // Our own form messages instead of the browser's pop-ups, for every form in every panel.
  useEffect(() => installFormValidation(), []);
  useEffect(() => installStackedTables(), []);
  // Hovering a nav link starts loading that page's code.
  useEffect(() => installRoutePrefetch(), []);
  // A new deploy is picked up on the next click, with no hard refresh.
  useEffect(() => installAutoUpdate(), []);
  // Websocket events keep the data cache fresh.
  useEffect(() => installRealtimeCache(), []);

  return (
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
      <ToastHost />
      <ConfirmHost />
      <FilePreviewHost />
      <TooltipHost />
      <ProgressToastHost />
    </QueryClientProvider>
  );
};
