import Vault from '../app/vault.js';

describe('Saved passwords (Vault)', function () {
    "use strict";

    let storage;
    function makeStorage() {
        const data = {};
        return {
            data: data,
            getItem(k) { return k in data ? data[k] : null; },
            setItem(k, v) { data[k] = String(v); },
            removeItem(k) { delete data[k]; },
        };
    }

    // few rounds: the tests do not need slow key stretching
    const make = () => new Vault(storage, "v", 1000);

    beforeEach(function () {
        if (!Vault.supported) { this.skip(); }
        storage = makeStorage();
    });

    it('should save and load a password', async function () {
        const v = make();
        expect(v.exists).to.be.false;
        await v.create("correct horse");
        expect(v.exists).to.be.true;
        expect(v.unlocked).to.be.true;
        await v.save("host:5900/", "s3cret-pw");
        expect(v.has("host:5900/")).to.be.true;
        expect(await v.load("host:5900/")).to.equal("s3cret-pw");
        expect(await v.load("other:5900/")).to.be.null;
        expect(v.ids()).to.deep.equal(["host:5900/"]);
    });

    it('should not leave the password readable in storage', async function () {
        const v = make();
        await v.create("correct horse");
        await v.save("host:5900/", "s3cret-pw");
        const text = storage.data.v;
        expect(text).to.not.include("s3cret-pw");
        expect(text).to.not.include("correct horse");
    });

    it('should need the right passphrase', async function () {
        const a = make();
        await a.create("correct horse");
        await a.save("h", "pw1");
        const b = make();
        expect(b.unlocked).to.be.false;
        expect(await b.load("h")).to.be.null;
        expect(await b.unlock("wrong")).to.be.false;
        expect(b.unlocked).to.be.false;
        expect(await b.unlock("correct horse")).to.be.true;
        expect(await b.load("h")).to.equal("pw1");
        b.lock();
        expect(await b.load("h")).to.be.null;
    });

    it('should refuse to save while locked', async function () {
        const a = make();
        await a.create("pp");
        a.lock();
        let failed = false;
        try { await a.save("h", "x"); } catch (e) { failed = true; }
        expect(failed).to.be.true;
    });

    it('should not accept an entry moved to another server', async function () {
        const a = make();
        await a.create("pp");
        await a.save("one", "pw-one");
        const data = JSON.parse(storage.data.v);
        data.entries.two = data.entries.one;
        storage.data.v = JSON.stringify(data);
        expect(await a.load("two")).to.be.null;
        expect(await a.load("one")).to.equal("pw-one");
    });

    it('should forget one entry or everything', async function () {
        const a = make();
        await a.create("pp");
        await a.save("one", "1");
        await a.save("two", "2");
        a.forget("one");
        expect(a.has("one")).to.be.false;
        expect(await a.load("two")).to.equal("2");
        a.clear();
        expect(a.exists).to.be.false;
        expect(a.unlocked).to.be.false;
    });

    it('should cope with damaged storage', async function () {
        storage.data.v = "{not json";
        const a = make();
        expect(a.exists).to.be.false;
        expect(await a.unlock("pp")).to.be.false;
        await a.create("pp");
        expect(a.exists).to.be.true;
    });
});
