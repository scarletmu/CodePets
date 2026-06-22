import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isPetState, PET_STATES } from '../src/types';

test('PET_STATES 恰好是四个高层状态', () => {
  assert.deepEqual([...PET_STATES], ['IDLE', 'RUNNING', 'WAITING', 'OFFLINE']);
});

test('isPetState 接受全部合法状态', () => {
  for (const s of PET_STATES) assert.equal(isPetState(s), true, s);
});

test('isPetState 拒绝非法值', () => {
  for (const v of ['idle', 'running', '', 'NOPE', 0, 1, null, undefined, {}, ['IDLE']]) {
    assert.equal(isPetState(v), false, String(v));
  }
});
