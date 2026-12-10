#include "Core/REScientificBridgeSubsystem.h"
#include "HttpModule.h"
#include "Interfaces/IHttpResponse.h"
#include "Serialization/JsonWriter.h"
#include "Serialization/JsonSerializer.h"
#include "Misc/ConfigCacheIni.h"

void UREScientificBridgeSubsystem::Initialize(FSubsystemCollectionBase& Collection)
{
    Super::Initialize(Collection);
    FString Configured;
    if (GConfig && GConfig->GetString(TEXT("RealityEngine.ScientificBridge"), TEXT("EndpointUrl"), Configured, GEngineIni)) EndpointUrl = Configured;
    if (GConfig) GConfig->GetFloat(TEXT("RealityEngine.ScientificBridge"), TEXT("TimeoutSeconds"), TimeoutSeconds, GEngineIni);
}

void UREScientificBridgeSubsystem::PostJson(const FString& Route, const FString& JsonBody, FREScientificResponseDelegate Callback)
{
    TSharedRef<IHttpRequest, ESPMode::ThreadSafe> Req = FHttpModule::Get().CreateRequest();
    Req->SetURL(EndpointUrl + Route);
    Req->SetVerb(TEXT("POST"));
    Req->SetTimeout(TimeoutSeconds);
    Req->SetHeader(TEXT("Content-Type"), TEXT("application/json"));
    Req->SetContentAsString(JsonBody);
    Req->OnProcessRequestComplete().BindLambda([Callback](FHttpRequestPtr, FHttpResponsePtr Resp, bool bOk)
    {
        Callback.ExecuteIfBound(bOk && Resp.IsValid() && EHttpResponseCodes::IsOk(Resp->GetResponseCode()), Resp.IsValid() ? Resp->GetContentAsString() : TEXT("{"error":"Connection failed"}"));
    });
    Req->ProcessRequest();
}

void UREScientificBridgeSubsystem::GetJson(const FString& Route, FREScientificResponseDelegate Callback)
{
    TSharedRef<IHttpRequest, ESPMode::ThreadSafe> Req = FHttpModule::Get().CreateRequest();
    Req->SetURL(EndpointUrl + Route);
    Req->SetVerb(TEXT("GET"));
    Req->SetTimeout(TimeoutSeconds);
    Req->OnProcessRequestComplete().BindLambda([Callback](FHttpRequestPtr, FHttpResponsePtr Resp, bool bOk)
    {
        Callback.ExecuteIfBound(bOk && Resp.IsValid() && EHttpResponseCodes::IsOk(Resp->GetResponseCode()), Resp.IsValid() ? Resp->GetContentAsString() : TEXT("{"error":"Connection failed"}"));
    });
    Req->ProcessRequest();
}

void UREScientificBridgeSubsystem::SubmitNaturalLanguagePrompt(const FString& Prompt, FREScientificResponseDelegate Callback)
{
    TSharedRef<FJsonObject> Obj = MakeShared<FJsonObject>();
    Obj->SetStringField(TEXT("prompt"), Prompt);
    FString Body; TSharedRef<TJsonWriter<>> W = TJsonWriterFactory<>::Create(&Body);
    FJsonSerializer::Serialize(Obj, W);
    PostJson(TEXT("/api/prompt"), Body, Callback);
}

void UREScientificBridgeSubsystem::ExecuteCommandEnvelope(const FString& EnvelopeJson, FREScientificResponseDelegate Callback) { PostJson(TEXT("/api/execute"), EnvelopeJson, Callback); }
void UREScientificBridgeSubsystem::RequestUnrealWorldState(FREScientificResponseDelegate Callback) { GetJson(TEXT("/api/world/unreal"), Callback); }

void UREScientificBridgeSubsystem::LoadWorldTemplate(const FString& TemplateName, FREScientificResponseDelegate Callback)
{
    PostJson(TEXT("/api/world/template"), FString::Printf(TEXT("{"template":"%s"}"), *TemplateName), Callback);
}

void UREScientificBridgeSubsystem::SaveCurrentWorld(const FString& Filename, bool bOverwrite, FREScientificResponseDelegate Callback)
{
    PostJson(TEXT("/api/worlds/save"), FString::Printf(TEXT("{"filename":"%s","overwrite":%s}"), *Filename, bOverwrite ? TEXT("true") : TEXT("false")), Callback);
}

void UREScientificBridgeSubsystem::CreateExperimentBranch(const FString& BranchName, double GravityY, FREScientificResponseDelegate Callback)
{
    PostJson(TEXT("/api/world/branch"), FString::Printf(TEXT("{"name":"%s","envPatch":{"gravity":[0,%f,0]}}"), *BranchName, GravityY), Callback);
}

void UREScientificBridgeSubsystem::RequestOpticalBenchTrace(FREScientificResponseDelegate Callback) { PostJson(TEXT("/api/optics/trace"), TEXT("{}"), Callback); }
void UREScientificBridgeSubsystem::RequestGeometryValidation(const FString& PayloadJson, FREScientificResponseDelegate Callback) { PostJson(TEXT("/api/validate/geometry"), PayloadJson, Callback); }
