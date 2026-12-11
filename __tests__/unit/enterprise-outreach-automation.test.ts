import {
  classifyOutreachReply,
  nextFollowUpDelayDays,
  requiresHumanApproval,
  shouldStopOutreach,
} from '@/lib/enterprise-outreach-automation';

describe('enterprise outreach reply automation', () => {
  it('stops on unsubscribe and wrong-contact replies', () => {
    expect(shouldStopOutreach(classifyOutreachReply('Please remove me from future emails'))).toBe(true);
    expect(shouldStopOutreach(classifyOutreachReply('I am the wrong contact'))).toBe(true);
  });

  it('schedules deterministic follow-ups', () => {
    expect(nextFollowUpDelayDays(classifyOutreachReply('I am out of office until Monday'))).toBe(7);
    expect(nextFollowUpDelayDays(classifyOutreachReply('Please contact us next quarter'))).toBe(30);
  });

  it('routes questions and unclear replies to a human', () => {
    expect(requiresHumanApproval(classifyOutreachReply('How does the reporting integration work?'))).toBe(true);
    expect(requiresHumanApproval(classifyOutreachReply('Thanks for reaching out'))).toBe(true);
  });
});
