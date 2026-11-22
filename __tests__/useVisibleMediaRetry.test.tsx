import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import useVisibleMediaRetry from '../src/hooks/useVisibleMediaRetry';

function Probe({ visible = true, failed = true, mediaKey = 'photo', retry }: {
  visible?: boolean; failed?: boolean; mediaKey?: string; retry: () => void;
}) {
  useVisibleMediaRetry(visible, failed, retry, mediaKey);
  return null;
}

test('retries once per visit, throttles re-entry, and cancels offscreen work', async () => {
  jest.useFakeTimers();
  const retry = jest.fn();
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  try {
    await act(async () => { renderer = ReactTestRenderer.create(<Probe retry={retry} />); });
    await act(async () => { jest.advanceTimersByTime(0); });
    expect(retry).toHaveBeenCalledTimes(1);
    await act(async () => { renderer.update(<Probe retry={retry} failed={false} />); });
    await act(async () => { renderer.update(<Probe retry={retry} />); });
    await act(async () => { jest.advanceTimersByTime(10_000); });
    expect(retry).toHaveBeenCalledTimes(1);
    await act(async () => { renderer.update(<Probe retry={retry} visible={false} />); });
    await act(async () => { renderer.update(<Probe retry={retry} />); });
    await act(async () => { jest.advanceTimersByTime(0); });
    expect(retry).toHaveBeenCalledTimes(2);
    await act(async () => { renderer.update(<Probe retry={retry} visible={false} />); });
    await act(async () => { renderer.update(<Probe retry={retry} />); });
    await act(async () => { jest.advanceTimersByTime(2_999); });
    expect(retry).toHaveBeenCalledTimes(2);
    await act(async () => { renderer.update(<Probe retry={retry} visible={false} />); });
    await act(async () => { jest.advanceTimersByTime(5_000); });
    expect(retry).toHaveBeenCalledTimes(2);
    await act(async () => { renderer.update(<Probe retry={retry} mediaKey="other-photo" />); });
    await act(async () => { jest.advanceTimersByTime(0); });
    expect(retry).toHaveBeenCalledTimes(3);
  } finally {
    await act(async () => { renderer?.unmount(); });
    jest.useRealTimers();
  }
});
