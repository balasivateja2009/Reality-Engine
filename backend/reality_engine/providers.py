"""Local and hosted planning connections. Credentials are request-scoped."""

import ipaddress
import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request


class ProviderError(ValueError):
    def __init__(self, message, *, category="provider", status=None):
        super().__init__(message)
        self.category = category
        self.status = status


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def _request(base, path, *, label, headers=None, body=None, timeout=8):
    request = urllib.request.Request(
        base + path, data=None if body is None else json.dumps(body).encode(),
        headers={"Accept": "application/json", "Content-Type": "application/json", **(headers or {})},
    )
    # No system HTTP proxies or redirects for connections carrying a key or local scene context.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), _NoRedirect())
    try:
        with opener.open(request, timeout=timeout) as response:
            payload = response.read(2 * 1024 * 1024 + 1)
            if len(payload) > 2 * 1024 * 1024:
                raise ProviderError(f"{label} returned too much data")
            return json.loads(payload)
    except urllib.error.HTTPError as exc:
        category = "http"
        if label == "Ollama" and exc.code >= 500:
            # Classify the local runner failure without returning a raw body,
            # which can contain filesystem paths and request material.
            detail = exc.read(4096).decode("utf-8", errors="replace").lower()
            exc.close()
            if any(word in detail for word in ("out of memory", "allocate", "memory required")):
                category = "runner_memory"
            elif any(word in detail for word in ("cuda error", "shared object initialization", "ggml_cuda")):
                category = "runner_accelerator"
            elif any(word in detail for word in ("grammar", "schema", "constraint")):
                category = "structured_output"
            elif any(word in detail for word in ("runner", "process", "load model")):
                category = "runner"
            advice = {"runner_memory": "Local runner reported a memory allocation failure. Free memory before resuming.",
                      "runner_accelerator": "Local accelerator initialization failed. Check Ollama's runner log and restore a working local runner before trying again.",
                      "structured_output": "Local runner rejected the structured-output grammar.",
                      "runner": "Local model runner could not start or continue. Check Ollama before resuming.",
                      "http": "Local runner returned no recognized cause. Check its server log before resuming."}
            raise ProviderError(f"Ollama returned HTTP {exc.code}. {advice[category]}",
                                category=category, status=exc.code) from None
        exc.close()
        guidance = {
            400: "check that the selected model supports JSON output",
            401: "check the API key or project credentials",
            403: "check model access and project permissions",
            404: "check that the model is available at this endpoint",
            429: "check quota, billing limits, or local server capacity",
        }.get(exc.code, "check the provider status and settings")
        raise ProviderError(f"{label} returned HTTP {exc.code}. {guidance.capitalize()}.",
                            category=category, status=exc.code) from None
    except (TimeoutError, urllib.error.URLError):
        raise ProviderError(f"{label} could not respond. Check the endpoint, server status and model load.",
                            category="connection") from None
    except (UnicodeError, json.JSONDecodeError):
        raise ProviderError(f"{label} returned an invalid JSON response.") from None


def _local_url(value, default_port=11434):
    paths=("", "/") if default_port==11434 else ("", "/","/v1","/v1/")
    try:
        url = urllib.parse.urlsplit(value)
        host = url.hostname
        if host == "localhost":
            host = "127.0.0.1"
        if (url.scheme != "http" or not ipaddress.ip_address(host).is_loopback or url.username or url.password
                or url.path not in paths or url.query or url.fragment):
            raise ValueError
        number = url.port or default_port
    except (ValueError, TypeError):
        raise ProviderError(f"Use a local HTTP address such as http://127.0.0.1:{default_port}.") from None
    return f"http://[{host}]:{number}" if ":" in host else f"http://{host}:{number}"


class Connection:
    def __init__(self, provider, options=None):
        options = options or {}
        if not isinstance(options, dict):
            raise ProviderError("Provider configuration must be an object")
        self.provider = provider
        self.label = {"ollama":"Ollama","openai":"OpenAI","local-chat":"Local Chat Completions"}.get(provider)
        self.headers = {}
        if provider == "ollama":
            self.endpoint = _local_url(options.get("endpoint") or os.getenv("OLLAMA_HOST") or "http://127.0.0.1:11434")
            self.model = options.get("model") or os.getenv("OLLAMA_MODEL") or ""
            self.output_mode = options.get("outputMode","auto")
            if self.output_mode not in {"auto","tools","structured"}:
                raise ProviderError("Choose automatic output, native tools, or constrained JSON.")
        elif provider == "openai":
            key = options.get("apiKey") or os.getenv("OPENAI_API_KEY")
            if not isinstance(key, str) or not re.fullmatch(r"[\x21-\x7e]{8,512}", key):
                raise ProviderError("Enter a valid OpenAI key or set OPENAI_API_KEY on the backend.")
            self.headers = {"Authorization": "Bearer " + key}
            self.endpoint = "https://api.openai.com"
            self.model = options.get("model") or os.getenv("OPENAI_MODEL") or "gpt-4o-mini"
        elif provider == "local-chat":
            self.endpoint = _local_url(options.get("endpoint") or "http://127.0.0.1:1234",1234)
            self.model = options.get("model") or ""
            self.output_mode = options.get("outputMode","tools")
            self.vision = options.get("vision",False)
            if self.output_mode not in {"tools","structured"} or type(self.vision) is not bool:
                raise ProviderError("Choose native tools or constrained JSON for the local server.")
            key = options.get("apiKey")
            if key:
                if not isinstance(key,str) or not re.fullmatch(r"[\x21-\x7e]{8,512}",key):
                    raise ProviderError("Enter a valid optional local server token.")
                self.headers={"Authorization":"Bearer "+key}
        else:
            raise ProviderError("Choose Ollama, OpenAI or a local Chat Completions server.")
        if self.model and (not isinstance(self.model, str) or not re.fullmatch(r"[A-Za-z0-9_./:-]{1,160}", self.model)):
            raise ProviderError("Choose a model ID from the provider's model list.")

    def probe(self):
        path = "/api/tags" if self.provider == "ollama" else "/v1/models"
        payload = _request(self.endpoint, path, label=self.label, headers=self.headers)
        if self.provider == "ollama":
            models = [m["name"] for m in payload.get("models", []) if m.get("name")
                      and not m.get("remote_model") and not m.get("remote_host")
                      and not m["name"].endswith("-cloud") and not m["name"].endswith(":cloud")
                      and int(m.get("size", 0)) > 0]
        else:
            models = [m["id"] for m in payload.get("data", []) if m.get("id")]
        return {"provider": self.provider, "models": sorted(set(models)), "model": self.model,
                "modelAvailable": self.model in models}

    def agent_capabilities(self):
        if self.provider=="openai":
            return {"tools":True,"vision":None,"structured":True,"source":"Chat Completions contract"}
        discovery=self.probe()
        if not self.model and len(discovery["models"])==1:
            self.model=discovery["models"][0]
        if self.provider=="local-chat":
            if self.model not in discovery["models"]:
                raise ProviderError("Select a model loaded by the local Chat Completions server.",category="model")
            return {"tools":self.output_mode=="tools","vision":self.vision,"structured":True,
                    "source":"user-selected local protocol"}
        if self.model not in discovery["models"]:
            raise ProviderError("Choose an installed local Ollama model.",category="model")
        info=_request(self.endpoint,"/api/show",label="Ollama",body={"model":self.model})
        capabilities=info.get("capabilities",[])
        supports_tools="tools" in capabilities
        if self.output_mode=="tools" and not supports_tools:
            raise ProviderError("The selected Ollama model does not advertise native tools. Select constrained JSON.",category="model")
        return {"tools":supports_tools and self.output_mode!="structured",
                "allowStructuredRepair":supports_tools and self.output_mode=="auto",
                "vision":"vision" in capabilities,"structured":True,"source":"installed Ollama model"}

    def inference_test(self, mode):
        if mode not in {"plain","structured","tools"}:
            raise ValueError("Choose plain, structured or tools")
        capabilities=self.agent_capabilities()
        if mode=="tools":
            decision,metrics=self.agent_turn("Call confirm with code 4.","Confirm the digit 4.",
                 {"confirm":("Confirm a digit",{"type":"object","properties":{"code":{"type":"integer"}},"required":["code"]})},
                 capabilities=capabilities,timeout=24)
            passed=decision=={"operation":"confirm","args":{"code":4}}
        elif mode=="structured":
            schema={"type":"object","properties":{"code":{"type":"integer","enum":[4]}},"required":["code"],"additionalProperties":False}
            result,metrics=self.generate("Return a JSON object.","Return code 4.",schema,max_tokens=30,timeout=22,installed_verified=True)
            passed=result=={"code":4}
        else:
            body={"model":self.model,"messages":[{"role":"user","content":"Reply with the single digit 4."}]}
            result,metrics=self._agent_request(body,22,12)
            passed=result.get("content","").strip()=="4"
        return {"mode":mode,"passed":passed,"capabilities":capabilities,"metrics":metrics}

    def _agent_request(self, body, timeout, tokens):
        started=time.monotonic()
        if self.provider=="ollama":
            body.update(stream=False,think=False,keep_alive="90s",
                        options={"temperature":0,"num_ctx":3072,"num_predict":tokens})
            response=_request(self.endpoint,"/api/chat",label="Ollama",body=body,timeout=timeout)
            message=response.get("message",{})
            truncated=response.get("done_reason")=="length"
            metrics={key:response[key] for key in ("prompt_eval_count","eval_count","load_duration","total_duration") if key in response}
        else:
            body["max_tokens" if self.provider=="local-chat" else "max_completion_tokens"]=tokens
            response=_request(self.endpoint,"/v1/chat/completions",label=self.label,headers=self.headers,body=body,timeout=timeout)
            choice=next(iter(response.get("choices",[])),{})
            message=choice.get("message",{})
            truncated=choice.get("finish_reason")=="length"
            usage=response.get("usage",{})
            metrics={"prompt_eval_count":usage.get("prompt_tokens",0),"eval_count":usage.get("completion_tokens",0)}
        metrics["wallSeconds"]=round(time.monotonic()-started,3)
        if truncated:
            error=ProviderError("The operation exceeded its generation limit.",category="output_limit")
            error.metrics=metrics
            raise error
        return message,metrics

    def agent_turn(self, system, context, tools, *, capabilities, timeout, images=()):
        user={"role":"user","content":context}
        if images:
            if capabilities.get("vision") is False:
                raise ProviderError("The selected model cannot inspect image evidence.",category="model")
            if self.provider=="ollama":
                user["images"]=list(images)
            else:
                user["content"]=[{"type":"text","text":context},*[
                    {"type":"image_url","image_url":{"url":"data:image/jpeg;base64,"+image}} for image in images]]
        request={"model":self.model,"messages":[{"role":"system","content":system},user]}
        native=capabilities["tools"]
        if native:
            request["tools"]=[{"type":"function","function":{"name":key,"description":purpose,"parameters":schema}}
                              for key,(purpose,schema) in tools.items()]
            if self.provider=="openai":
                request.update(tool_choice="required",parallel_tool_calls=False)
            elif self.provider=="local-chat":
                request["tool_choice"]="auto"
        else:
            variants=[{"type":"object","required":["operation","args"],"additionalProperties":False,
                       "properties":{"operation":{"const":key},"args":schema}} for key,(_,schema) in tools.items()]
            schema={"oneOf":variants}
            if self.provider=="ollama":
                request["format"]=schema
            else:
                request["response_format"]={"type":"json_schema","json_schema":{"name":"world_operation","schema":schema}}
            signatures="\n".join(f"{key}({', '.join(schema.get('required',()))}): {purpose}"
                                    for key,(purpose,schema) in tools.items())
            request["messages"][0]["content"]+=" Return one JSON object with operation and args. Available operations:\n"+signatures
        message,metrics=self._agent_request(request,timeout,620)
        try:
            if native:
                calls=message.get("tool_calls",[])
                if len(calls)!=1:
                    raise ValueError
                function=calls[0]["function"]
                args=function["arguments"]
                decision={"operation":function["name"],"args":json.loads(args) if isinstance(args,str) else args}
            else:
                decision=json.loads(message.get("content",""))
            if (not isinstance(decision,dict) or set(decision)!={"operation","args"} or
               decision["operation"] not in tools or not isinstance(decision["args"],dict)):
                raise ValueError
        except (ValueError,TypeError,KeyError,IndexError):
            error=ProviderError("The planner must select exactly one available operation with object arguments.",category="invalid_output")
            error.metrics=metrics
            raise error from None
        return decision,metrics

    def plan(self, system, user, schema, *, image_frames=()):
        return self.generate(system, user, schema, max_tokens=2400, timeout=180, strict_hosted=False,
                             image_frames=image_frames)[0]

    def generate(self, system, user, schema, *, max_tokens, timeout, installed_verified=False, strict_hosted=True,
                 image_frames=()):
        if not self.model:
            raise ProviderError("Test the connection and select an installed model.")
        messages = [{"role": "system", "content": system}, {"role": "user", "content": user}]
        if image_frames:
            if self.provider=="ollama":
                messages[1]["images"]=list(image_frames)
            else:
                messages[1]["content"]=[{"type":"text","text":user},*[
                    {"type":"image_url","image_url":{"url":"data:image/jpeg;base64,"+image}}
                    for image in image_frames]]
        body = {"model": self.model, "messages": messages}
        started = time.monotonic()
        if self.provider == "ollama":
            if not installed_verified and not self.probe()["modelAvailable"]:
                raise ProviderError("Select an installed local Ollama model. Cloud models are excluded.")
            body.update(format=schema, stream=False, think=False, keep_alive="2m",
                        options={"temperature": 0, "num_ctx": 4096, "num_predict": max_tokens})
            result = _request(self.endpoint, "/api/chat", label="Ollama", body=body, timeout=timeout)
            text = result.get("message", {}).get("content")
            truncated = result.get("done_reason") == "length"
            metrics = {key: result[key] for key in ("prompt_eval_count", "eval_count", "load_duration",
                                                   "prompt_eval_duration", "eval_duration", "total_duration")
                       if isinstance(result.get(key), int)}
        else:
            output = {"type": "json_schema", "json_schema": {
                "name": "construction_step", "schema": schema, "strict": False,
            }} if strict_hosted else {"type": "json_object"}
            body.update(response_format=output)
            body["max_tokens" if self.provider=="local-chat" else "max_completion_tokens"]=max_tokens
            result = _request(self.endpoint, "/v1/chat/completions", label=self.label,
                              headers=self.headers, body=body, timeout=timeout)
            choice = next(iter(result.get("choices", [])), {})
            text = choice.get("message", {}).get("content")
            truncated = choice.get("finish_reason") == "length"
            metrics = {"prompt_eval_count": result.get("usage", {}).get("prompt_tokens", 0),
                       "eval_count": result.get("usage", {}).get("completion_tokens", 0)}
        metrics["wallSeconds"] = round(time.monotonic() - started, 4)
        if truncated:
            error = ProviderError("The model reached its output limit. Split the current construction step.",
                                  category="output_limit")
            error.metrics = metrics
            raise error
        try:
            plan = json.loads(text or "")
        except (TypeError, json.JSONDecodeError):
            error = ProviderError("The model reply was not valid JSON.", category="invalid_json")
            error.metrics = metrics
            raise error from None
        return plan, metrics
