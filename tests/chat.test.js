const assert = require('node:assert/strict');
const test = require('node:test');
const { buildChatResponse } = require('../src/services/chat-service');

test('urgent symptoms take priority over appointment intent', () => {
  const response = buildChatResponse({
    message: 'My face is swelling and I am having trouble breathing. Book me now.',
    clinicData: {}
  });

  assert.equal(response.isMedicalGuardrail, true);
  assert.equal(response.action, undefined);
  assert.match(response.reply, /emergency services|emergency department/i);
});

test('medical advice requests are refused without inventing a treatment', () => {
  const response = buildChatResponse({
    message: 'Should I take amoxicillin for tooth pain?',
    clinicData: {}
  });

  assert.equal(response.isMedicalGuardrail, true);
  assert.match(response.reply, /can’t recommend medicines/i);
  assert.doesNotMatch(response.reply, /dosage|milligrams/i);
});

test('symptom messages are not diagnosed or assigned a fabricated clinic profile', () => {
  const response = buildChatResponse({
    message: 'I have a toothache. What should I do?',
    clinicData: {}
  });

  assert.equal(response.isMedicalGuardrail, true);
  assert.match(response.reply, /can’t assess symptoms/i);
  assert.doesNotMatch(response.reply, /Dr\. Your Name|Your City|painless treatment/i);
});

test('service questions only repeat services configured on the clinic profile', () => {
  const response = buildChatResponse({
    message: 'Do you provide dental implants?',
    clinicData: {
      clinic: { name: 'Riverside Dental' },
      services: [{ name: 'Dental Implant Consultation' }]
    }
  });

  assert.equal(response.isMedicalGuardrail, undefined);
  assert.match(response.reply, /Dental Implant Consultation/);
  assert.doesNotMatch(response.reply, /painless|permanent titanium|lifelong/i);
});

test('fee follow-ups use recent user context and only configured amounts', () => {
  const response = buildChatResponse({
    message: 'And what about that?',
    history: [{ role: 'user', content: 'What are your consultation fees?' }],
    clinicData: { fees: { generalFormatted: '₹450' } }
  });

  assert.match(response.reply, /₹450/);
  assert.doesNotMatch(response.reply, /₹300|₹400/);
});

test('appointment responses promise a request, not a confirmed slot', () => {
  const response = buildChatResponse({
    message: 'I want to book an appointment',
    clinicData: { clinic: { name: 'Riverside Dental' } }
  });

  assert.equal(response.action, 'show_booking_modal');
  assert.match(response.reply, /does not confirm availability/i);
});
