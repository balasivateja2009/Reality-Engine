#include "AI/REAIOrchestratorComponent.h"
#include "Core/REScientificBridgeSubsystem.h"
#include "Core/REWorldManagerSubsystem.h"
#include "Engine/GameInstance.h"

void UREAIOrchestratorComponent::AskRealityEngine(const FString& NaturalLanguageObjective)
{
    UWorld* W = GetWorld(); if (!W) return;
    UGameInstance* GI = W->GetGameInstance(); if (!GI) return;
    auto* B = GI->GetSubsystem<UREScientificBridgeSubsystem>();
    auto* M = W->GetSubsystem<UREWorldManagerSubsystem>();
    if (!B || !M) return;
    B->SubmitNaturalLanguagePrompt(NaturalLanguageObjective, FREScientificResponseDelegate::CreateLambda([B, M](bool bOk, const FString& Resp) {
        if (!bOk) return;
        B->RequestUnrealWorldState(FREScientificResponseDelegate::CreateUObject(M, &UREWorldManagerSubsystem::SyncFromUnrealAdapterJson));
        M->LoadSimulationPlaybackJson(Resp);
    }));
}
