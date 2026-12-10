#pragma once
#include "CoreMinimal.h"
#include "Subsystems/WorldSubsystem.h"
#include "Core/REWorldTypes.h"
#include "World/REPhysicalEntityActor.h"
#include "REWorldManagerSubsystem.generated.h"

UCLASS()
class REALITYENGINE_API UREWorldManagerSubsystem : public UTickableWorldSubsystem
{
    GENERATED_BODY()
public:
    virtual void Tick(float DeltaTime) override;
    virtual TStatId GetStatId() const override { RETURN_QUICK_DECLARE_CYCLE_STAT(UREWorldManagerSubsystem, STATGROUP_Tickables); }
    UFUNCTION(BlueprintCallable) void SyncFromUnrealAdapterJson(const FString& AdapterJson);
    UFUNCTION(BlueprintCallable) void LoadSimulationPlaybackJson(const FString& SimResultJson);
    UFUNCTION(BlueprintCallable) void SetPaused(bool bInPaused) { bSimulationPaused = bInPaused; }
    UFUNCTION(BlueprintCallable) void TogglePause();
    UFUNCTION(BlueprintCallable) void StepOnce();
    UFUNCTION(BlueprintCallable) void ToggleOverlays();
    UFUNCTION(BlueprintCallable) void SetTimeScale(float InScale) { TimeScale = FMath::Clamp(InScale, 0.05f, 10.0f); }
    UFUNCTION(BlueprintCallable) void ResetPlayback() { PlaybackTime = 0.0; }
    UFUNCTION(BlueprintCallable) void RequestUndo();
    UFUNCTION(BlueprintCallable) void RequestRedo();
    void SelectEntity(AREPhysicalEntityActor* Actor);
    AREPhysicalEntityActor* GetSelectedEntity() const;
    void MoveSelectedEntity(const FVector& TargetCm);
    void OpenTemplate(const FString& TemplateName);
    void SubmitPrompt(const FString& Prompt);
    void RunMechanics();
    void SetVerticalGravity(double GravityY);
    void SaveWorld(const FString& Name);
    void LoadWorld(const FString& Filename);
    const FString& GetStatus() const { return Status; }
    const FString& GetWorldName() const { return WorldName; }
    double GetVerticalGravity() const { return VerticalGravity; }
    bool IsBusy() const { return bRequestPending; }
    double GetPlaybackTime() const { return PlaybackTime; }
private:
    UPROPERTY() TMap<FString, TObjectPtr<AREPhysicalEntityActor>> SpawnedEntities;
    TArray<FRETemporalFrame> PlaybackFrames;
    TArray<TPair<FString, FString>> DistanceLinks;
    FString SelectedId;
    FString WorldId;
    FString Status;
    FString WorldName;
    double VerticalGravity = 0.0;
    bool bRequestPending = false;
    double PlaybackTime = 0.0;
    float TimeScale = 1.0f;
    bool bSimulationPaused = false;
    bool bShowOverlays = false;
    bool SyncFromUnrealAdapter(const class FJsonObject& State);
    void ApplyFrameAtTime(double T);
    void ExecuteAction(const FString& Action, const TSharedRef<class FJsonObject>& Params);
    void SendWorldRequest(const FString& Route, const TSharedRef<class FJsonObject>& Body, const FString& SuccessMessage, bool bRefresh);
};
