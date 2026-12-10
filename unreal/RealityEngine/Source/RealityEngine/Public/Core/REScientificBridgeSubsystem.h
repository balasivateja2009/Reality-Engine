#pragma once
#include "CoreMinimal.h"
#include "Subsystems/GameInstanceSubsystem.h"
#include "Interfaces/IHttpRequest.h"
#include "REScientificBridgeSubsystem.generated.h"

DECLARE_DELEGATE_TwoParams(FREScientificResponseDelegate, bool /*bSuccess*/, const FString& /*JsonPayload*/);

UCLASS()
class REALITYENGINE_API UREScientificBridgeSubsystem : public UGameInstanceSubsystem
{
    GENERATED_BODY()
public:
    virtual void Initialize(FSubsystemCollectionBase& Collection) override;
    UFUNCTION(BlueprintCallable) void SetEndpointUrl(const FString& InUrl) { EndpointUrl = InUrl; }
    void PostJson(const FString& Route, const FString& JsonBody, FREScientificResponseDelegate Callback);
    void GetJson(const FString& Route, FREScientificResponseDelegate Callback);
    void SubmitNaturalLanguagePrompt(const FString& Prompt, FREScientificResponseDelegate Callback);
    void ExecuteCommandEnvelope(const FString& EnvelopeJson, FREScientificResponseDelegate Callback);
    void RequestUnrealWorldState(FREScientificResponseDelegate Callback);
    void LoadWorldTemplate(const FString& TemplateName, FREScientificResponseDelegate Callback);
    void SaveCurrentWorld(const FString& Filename, bool bOverwrite, FREScientificResponseDelegate Callback);
    void CreateExperimentBranch(const FString& BranchName, double GravityY, FREScientificResponseDelegate Callback);
    void RequestOpticalBenchTrace(FREScientificResponseDelegate Callback);
    void RequestGeometryValidation(const FString& PayloadJson, FREScientificResponseDelegate Callback);
private:
    FString EndpointUrl = TEXT("http://127.0.0.1:8765");
    float TimeoutSeconds = 15.0f;
};
