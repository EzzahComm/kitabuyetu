import { readEnterpriseMailbox } from '@/lib/enterprise-outreach-imap';

const mockSearch = jest.fn();
const mockFetchOne = jest.fn();
const mockLock = jest.fn();
const mockRelease = jest.fn();
const mockMailbox = { uidValidity: 10n, uidNext: 28 };

jest.mock('imapflow', () => ({
  ImapFlow: jest.fn().mockImplementation(() => ({
    mailbox: mockMailbox,
    connect: jest.fn().mockResolvedValue(undefined),
    getMailboxLock: mockLock,
    search: mockSearch,
    fetchOne: mockFetchOne,
    logout: jest.fn().mockResolvedValue(undefined),
  })),
}));

describe('enterprise outreach IMAP pagination', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockMailbox.uidValidity = 10n;
    mockMailbox.uidNext = 28;
    mockLock.mockResolvedValue({ release: mockRelease });
    mockFetchOne.mockImplementation(async (uid: number) => ({
      source: Buffer.from(`From: reply@example.org\r\nMessage-ID: <${uid}@example.org>\r\n\r\nBody`),
    }));
    jest.replaceProperty(process, 'env', {
      ...process.env,
      ENTERPRISE_IMAP_USER: 'test@example.org',
      ENTERPRISE_IMAP_PASSWORD: 'test',
    });
  });

  afterEach(() => jest.restoreAllMocks());

  it('resumes with the next batch and opens the mailbox read-only', async () => {
    mockSearch.mockResolvedValueOnce(Array.from({ length: 27 }, (_, i) => 27 - i));
    mockSearch.mockResolvedValueOnce([27, 26]);
    const cursors = new Map<string, number>();
    const loadCursor = async (key: string) => cursors.get(key) ?? 0;

    const first = await readEnterpriseMailbox(loadCursor);
    cursors.set(first.mailboxKey, first.lastUid);
    const second = await readEnterpriseMailbox(loadCursor);

    expect(mockLock).toHaveBeenCalledWith('INBOX', { readOnly: true });
    expect(mockSearch).toHaveBeenNthCalledWith(1, { uid: '1:27' }, { uid: true });
    expect(mockSearch).toHaveBeenNthCalledWith(2, { uid: '26:27' }, { uid: true });
    expect(first.messages).toHaveLength(25);
    expect(second.messages.map((message) => message.uid)).toEqual([26, 27]);
    expect(second.lastUid).toBe(27);
  });

  it('starts fresh when UIDVALIDITY changes and skips searches at the end of the inbox', async () => {
    const first = await readEnterpriseMailbox(async () => 27);
    expect(mockSearch).not.toHaveBeenCalled();

    mockMailbox.uidValidity = 11n;
    mockSearch.mockResolvedValue([1]);
    const second = await readEnterpriseMailbox(async (key) => (key === first.mailboxKey ? first.lastUid : 0));

    expect(second.mailboxKey).not.toBe(first.mailboxKey);
    expect(second.lastUid).toBe(1);
  });

  it('skips expunged UIDs and fails the batch when the server returns an incomplete message', async () => {
    mockSearch.mockResolvedValue([1, 2]);
    mockFetchOne.mockResolvedValueOnce(false);
    const batch = await readEnterpriseMailbox(async () => 0);
    expect(batch.messages.map((message) => message.uid)).toEqual([2]);

    mockFetchOne.mockResolvedValueOnce({});
    await expect(readEnterpriseMailbox(async () => 0)).rejects.toThrow('source missing for UID 1');
    expect(mockRelease).toHaveBeenCalledTimes(2);
  });
});
