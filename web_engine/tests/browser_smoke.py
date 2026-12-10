"""Exercise the packaged Worker through Chromium on a loopback-only in-memory server."""
import json
import os
import re
import shutil
import subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
server = subprocess.Popen(["node", "tools/review-server.mjs"], cwd=ROOT, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL, text=True)
try:
    url = re.search(r"http://\S+", server.stdout.readline()).group()
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH") or shutil.which("chromium"))
        page = browser.new_page()
        errors, external = [], []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("request", lambda r: external.append(r.url) if r.url.startswith("https:") else None)
        page.set_default_timeout(10000)
        page.goto(url)
        expect(page.locator("#question")).to_be_visible()
        page.locator("#files").set_input_files({"name": "profile.csv", "mimeType": "text/csv",
                                               "buffer": b"x,mass_density\n0,2\n1,3\n2,4\n3,5\n4,6"})
        expect(page.locator("#status")).to_contain_text("added")
        page.locator("#question").fill("What is the mean mass density?")
        page.locator("#investigate").click()
        expect(page.locator("#answer")).to_contain_text("Mean of observed samples")
        expect(page.locator("#answer")).to_contain_text("4")
        assert "Expectation value" not in page.locator("#answer").inner_text()

        page.locator("#activeAI").click()
        page.locator("#provider").select_option("manual")
        page.locator("#closeAI").click()
        page.locator("#question").fill("Read the two numeric columns and compute their linear slope.")
        page.locator("#investigate").click()
        page.wait_for_function("document.querySelector('#manualPacket').value.length > 0")
        packet = json.loads(page.locator("#manualPacket").input_value())
        assert packet["callProtocol"]["schema"] == "rdbg.call-graph.v1"
        asset = packet["evidence"][0]["id"]
        calls = [
            {"id":"fit", "tool":"data.analyze", "args":{"pairs":{"$from":"read","path":["pairs"]}}, "evidenceIds":[]},
            {"id":"read","tool":"asset.series","args":{"assetId":asset,"xColumn":0,"yColumn":1},"evidenceIds":[asset]}
        ]
        response = {"requestId":packet["requestId"], "answer":"Calculate slope", "calls":calls,
                    "assumptions":[], "missingEvidence":[]}
        page.locator("#manualReply").fill(json.dumps(response))
        page.locator("#runManual").click()
        expect(page.locator("#status")).to_contain_text("Calculations finished")
        with page.expect_download() as download:
            page.locator("#download").click()
        report = json.loads(Path(download.value.path()).read_text())
        result, source = report["rounds"][-1]["results"]
        assert result["result"]["slope"] == 1 and result["evidenceIds"] == [asset]
        assert source["result"]["provenance"]["sha256"] == packet["evidence"][0]["sha256"]
        assert result["node"]["dependsOn"] == ["read"] and report["verified"] is False
        # Exercise the real browser image decoder and stereo dispatch using generated
        # rectified textures of known disparity, not precomputed point arrays.
        stereo = page.evaluate("""async () => {
          const w=100,h=64,d=5, pixels=new Uint8Array(w*h); let seed=27141;
          for(let i=0;i<pixels.length;i++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;pixels[i]=seed>>>24;}
          async function image(id,shift){
            const c=document.createElement('canvas');c.width=w;c.height=h;
            const ctx=c.getContext('2d'), img=ctx.createImageData(w,h);
            for(let y=0;y<h;y++)for(let x=0;x<w;x++){
              const i=(y*w+x)*4,g=pixels[y*w+Math.min(w-1,x+shift)];
              img.data.set([g,g,g,255],i);
            }
            ctx.putImageData(img,0,0);
            const blob=await new Promise(r=>c.toBlob(r,'image/png'));
            return {id,name:id+'.png',type:'image/png',blob};
          }
          const assets=await Promise.all([image('a',0),image('b',d)]);
          const call={tool:'asset.stereo',args:{assetId:'a',secondAssetId:'b',rectified:true,
            fx:110,fy:114,cx:45,cy:30,baselineMeters:.13,maxDisparity:13,stride:6},evidenceIds:['a','b']};
          const packet={evidence:assets.map(a=>({id:a.id}))};
          const [r]=await RDEngine.execute({calls:[call]},packet,assets);
          if(r.error)throw Error(r.error);
          const good=r.result.points.filter(p=>Math.abs(p.pointMeters[2]-110*.13/d)<1e-8).length;
          packet.evidence[1].sha256='0'.repeat(64);
          const [bad]=await RDEngine.execute({calls:[call]},packet,assets);
          return {good,total:r.result.valid,hashes:r.result.provenance.sha256.length,mismatch:bad.node.state};
        }""")
        assert stereo["good"] >= .97 * stereo["total"] and stereo["total"] > 70, stereo
        assert stereo["hashes"] == 2 and stereo["mismatch"] == "failed", stereo
        assert not errors and not external, (errors, external)
        print("PASS Chromium", browser.version, "pairing, temporary CSV upload, local answer, manual composed call, JSON export, original PNG stereo, mismatched hash.")
        print(json.dumps(stereo), "Uncaught page errors: 0. External HTTPS requests: 0.")
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=5)
