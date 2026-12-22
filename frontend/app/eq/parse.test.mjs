import assert from 'node:assert/strict';
import test from 'node:test';
import { parseEqMessage } from './parse.ts';

test('extracts a WhatsApp request with a plain passenger name and a separate requester', () => {
  const data = parseEqMessage([
    'Good morning Sir,',
    'Please find details on the format below:',
    'PNR no: 4700000000',
    'Train no: 20663 MAS Vande Bharat',
    'DOJ: 23.12.2026',
    'Class: EC',
    'SBC to MAS',
    'Name: Sample Passenger',
    'Mob. 9000000001. Req by Sample Requester - Sample licensee.',
  ].join('\r\n'));

  assert.deepEqual(data, {
    pnr: '4700000000', train: '20663 MAS Vande Bharat', journeyDate: '23.12.2026',
    from: 'SBC', to: 'MAS', travelClass: 'EC', berths: '1', mobile: '9000000001',
    requesterName: 'Sample Requester', designation: 'Sample licensee',
    passengers: ['Sample Passenger', '', ''],
  });
});

test('extracts compact numbered names without treating the passenger index as a seat count', () => {
  const data = parseEqMessage('Train 16348, DOJ 16/10/2026, PNR 4700000000, from CCT to KQJ, class SL, 2 berths. Passenger 1: Sample One (F/37). Passenger 2: Sample Two (M/16). Mobile: 9000000001. Requested by: Sample Adviser. Designation: CCTC. Reason: Travelling home with child.');

  assert.deepEqual(data.passengers, ['Sample One (F/37)', 'Sample Two (M/16)', '']);
  assert.equal(data.berths, '2');
  assert.equal(data.requesterName, 'Sample Adviser');
  assert.equal(data.designation, 'CCTC');
});

test('keeps passenger name lists and the requester section distinct', () => {
  const data = parseEqMessage('Passenger names: Sample A, Sample B\nPassenger mobile: 9000000001\nRequested by:\nName: Sample Requester');

  assert.deepEqual(data.passengers, ['Sample A', 'Sample B', '']);
  assert.equal(data.mobile, '9000000001');
  assert.equal(data.requesterName, 'Sample Requester');
  assert.equal(parseEqMessage('Requested by:\nName: Sample Requester').passengers, undefined);
});

test('reads formatted WhatsApp labels and stops the passenger name before mobile', () => {
  const data = parseEqMessage('• *PNR no:* 4700000000\n- *Name:* Sample Passenger. Mob. 9000000001');

  assert.deepEqual(data.passengers, ['Sample Passenger', '', '']);
  assert.equal(data.pnr, '4700000000');
  assert.equal(data.mobile, '9000000001');
});

test('reads labeled stations on the same line or on separate lines', () => {
  for (const route of ['From: SBC To: MAS', 'From: SBC\nTo: MAS', 'From: SBC to MAS']) {
    const data = parseEqMessage(route);

    assert.equal(data.from, 'SBC', route);
    assert.equal(data.to, 'MAS', route);
  }
});
